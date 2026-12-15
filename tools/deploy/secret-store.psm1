<#
05M M17: Windows DPAPI-protected secret storage with auditable retrieval (owner-approved Option A, Dec 14 2026).

Scope, exactly as authorized: an auditable, access-controlled RETRIEVAL PATH for staging secrets. This module does
not split any key, create a Bungie application, rotate anything, or touch a live credential. Key separation,
Origin review, credential policy and rotation stay with the separately tracked API Security Hardening milestone;
this module's store is deliberately key-agnostic (store/retrieve by name) so that milestone can add entries to it
later without any rework here.

Threat model and limits (state plainly, never overclaim):
- DPAPI (CurrentUser scope, via Export-Clixml / Import-Clixml) ties a stored secret to the Windows account and
  machine that stored it. It protects against another account, another machine, or a copy of the file elsewhere
  reading the plaintext. It does NOT protect against the *same* Windows account and machine -- any code or person
  who can already run PowerShell as that user can call Unprotect-D2RCSecret themselves. The audit log below is
  therefore auditable on the documented path, not tamper-proof against that same identity: a local process running
  as that user could also append a forged line. Treat the log as an operational record, not a security boundary.
- DPAPI is Windows-only. This module's DPAPI-specific functions (Protect-D2RCSecret, Unprotect-D2RCSecret's actual
  decrypt step) cannot run on Linux/macOS, including GitHub's ubuntu-latest CI runner. The path-validation and
  audit-log functions below are written to run on any platform PowerShell (7+) supports, specifically so they CAN
  be exercised in that CI, and secret_store_tests.ps1 skips only the DPAPI round-trip there, explicitly, rather
  than silently passing or being left out of discovery.
- No new dependency, no paid service: everything here is built into Windows PowerShell 5.1 / PowerShell 7.
#>

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

# The one place platform is decided, used everywhere this module needs to know.
# PowerShell 5.1 ships on Windows only (no other build of 5.1 exists), so the version check alone is trustworthy
# there -- confirmed: spoofing $env:OS has no effect on that branch, since the version check short-circuits first.
# On PowerShell 6+, $env:OS is an ordinary environment variable a script or a misconfigured environment could set
# to "Windows_NT" on a genuinely non-Windows machine, spoofing a naive check into reporting DPAPI available when
# it is not (confirmed by direct test: an earlier version of this function used $env:OS on that branch). $IsWindows
# is a genuine, read-only automatic variable there instead -- not influenced by any environment variable, and not
# assigned to directly here (that name is read-only in PS7+; a same-named local would collide with it) -- read via
# Get-Variable, which also makes this parse and run safely under Set-StrictMode on 5.1, where $IsWindows does not
# exist as a variable at all (confirmed: Get-Variable -ErrorAction SilentlyContinue returns nothing there; never
# reached on that branch regardless, since the version check above already returned).
function Test-D2RCDpapiAvailable {
  if ($PSVersionTable.PSVersion.Major -lt 6) { return $true }
  return [bool](Get-Variable -Name IsWindows -ValueOnly -ErrorAction SilentlyContinue)
}

# ---- real-path resolution: a `subst` drive letter or an NTFS junction/symlink is not resolved by
# [IO.Path]::GetFullPath, so checking only that leaves an actual bypass -- `subst Z: C:\...\OneDrive\...`, or a
# junction under some other name pointing into it, both leave the path TEXT free of the word "OneDrive" while the
# bytes written still land in the synced folder. CLAUDE.md itself documents `subst R: ...` as a pattern this very
# project's own tests use, so this is not a theoretical edge case. GetFinalPathNameByHandleW (a Win32 API, called
# here via P/Invoke -- no new dependency, no new module) resolves both. Falls back to the unresolved path, not to
# "assume safe", when the path does not exist yet or on a platform where this API is unavailable (non-Windows).
if (-not ([System.Management.Automation.PSTypeName]'D2RC.Win32Path').Type) {
  Add-Type -Namespace D2RC -Name Win32Path -MemberDefinition @'
    [System.Runtime.InteropServices.DllImport("kernel32.dll", CharSet = System.Runtime.InteropServices.CharSet.Unicode, SetLastError = true)]
    public static extern Microsoft.Win32.SafeHandles.SafeFileHandle CreateFile(string lpFileName, uint dwDesiredAccess, uint dwShareMode, System.IntPtr lpSecurityAttributes, uint dwCreationDisposition, uint dwFlagsAndAttributes, System.IntPtr hTemplateFile);
    [System.Runtime.InteropServices.DllImport("kernel32.dll", CharSet = System.Runtime.InteropServices.CharSet.Unicode, SetLastError = true)]
    public static extern uint GetFinalPathNameByHandle(Microsoft.Win32.SafeHandles.SafeFileHandle hFile, System.Text.StringBuilder lpszFilePath, uint cchFilePath, uint dwFlags);
'@ -ErrorAction SilentlyContinue
}
function Resolve-RealHandlePath {
  # Resolves exactly one EXISTING path via a real handle; never walks ancestors itself (that is Resolve-RealPath's
  # job, below) and never assumes safety -- returns $null, not the unresolved text, when it cannot resolve, so a
  # caller can tell "resolved" apart from "gave up" instead of silently treating a failure as the literal path.
  [CmdletBinding()] param([Parameter(Mandatory)][string]$Path)
  try {
    if (-not (Get-Command Add-Type -ErrorAction SilentlyContinue) -or -not ([System.Management.Automation.PSTypeName]'D2RC.Win32Path').Type) { return $null }
    $FILE_FLAG_BACKUP_SEMANTICS = 0x02000000; $OPEN_EXISTING = 3
    $h = [D2RC.Win32Path]::CreateFile($Path, 0, 7, [IntPtr]::Zero, $OPEN_EXISTING, $FILE_FLAG_BACKUP_SEMANTICS, [IntPtr]::Zero)
    if (-not $h -or $h.IsInvalid) { return $null }
    try {
      $sb = New-Object System.Text.StringBuilder 4096
      $n = [D2RC.Win32Path]::GetFinalPathNameByHandle($h, $sb, 4096, 0)
      if ($n -eq 0) { return $null }
      return ($sb.ToString() -replace '^\\\\\?\\', '')
    } finally { $h.Dispose() }
  } catch { return $null }
}
function Resolve-RealPath {
  # A destination that does not exist yet (e.g. the store root on its very first run) cannot be opened for a
  # handle at all -- returning the unresolved path there, as an earlier version of this function did, would let
  # a `subst`/junction bypass through for exactly the first-run case, which is the one every real deployment
  # actually hits. Walks up to the nearest EXISTING ancestor, resolves that ancestor for real, then reattaches
  # the still-missing tail components (themselves plain names with no further indirection of their own, since
  # nothing has been created at them yet) onto the resolved ancestor.
  #
  # Returns $null, distinct from any string, when an ancestor DOES exist but its real path could not be
  # resolved (Add-Type failed to load, CreateFile/GetFinalPathNameByHandle failed for some other reason) -- an
  # earlier version silently fell back to the unresolved text here, which is exactly the bypass this function
  # exists to close: trusting unresolved text when resolution of something real was attempted and failed is no
  # different from never attempting it. The caller (Test-SyncedDirectoryPath) treats $null as "refuse", not as
  # "assume safe". When NO existing ancestor is found at all (a path that is not under anything real, on any
  # drive), there is nothing to verify the identity of, and the unresolved text is returned as before -- that is
  # not a bypass of anything, since no real directory is involved yet either way.
  [CmdletBinding()] param([Parameter(Mandatory)][string]$Path)
  try {
    $full = try { [IO.Path]::GetFullPath($Path) } catch { $Path }
    $tail = @()
    $probe = $full
    for ($i = 0; $i -lt 64; $i++) {
      if (Test-Path -LiteralPath $probe) { break }
      $leaf = Split-Path -Leaf $probe
      $parent = Split-Path -Parent $probe
      if (-not $parent -or $parent -eq $probe) { break }   # reached a root with nothing existing at all
      $tail = @($leaf) + $tail
      $probe = $parent
    }
    if (-not (Test-Path -LiteralPath $probe)) { return $full }   # no existing ancestor anywhere; nothing real to verify
    if (-not (Test-D2RCDpapiAvailable)) { return $full }   # non-Windows: no kernel32/junction concept here; text checks still run on $full
    $resolvedAncestor = Resolve-RealHandlePath $probe
    if (-not $resolvedAncestor) { return $null }   # an existing ancestor's real path could not be resolved -- refuse, never assume safe
    if ($tail.Count -eq 0) { return $resolvedAncestor }
    return (Join-Path $resolvedAncestor ($tail -join [IO.Path]::DirectorySeparatorChar))
  } catch { return $null }   # never silently assume safe on an unexpected error either
}

# ---- synchronized-directory detection (best effort, documented as such) ----
# OneDrive sets these two environment variables reliably; that is the one thing this function treats as fact.
# The folder-name check below (Dropbox, Google Drive, iCloud Drive) is a heuristic on the path text alone --
# it catches the common default folder names, nothing more, and is documented as a heuristic rather than a
# guarantee. A path is never silently assumed safe: callers refuse to proceed on a hit and report why. Checked
# on BOTH the path as given and its real-path resolution (Resolve-RealPath), so a subst drive or a junction
# cannot hide a path that is physically inside a synced folder.
function Test-SyncedDirectoryPath {
  [CmdletBinding()] param([Parameter(Mandatory)][string]$Path)
  $resolved = Resolve-RealPath $Path
  if ($null -eq $resolved) { return $true }   # an existing ancestor could not be resolved for real -- refuse, never assume safe
  foreach ($candidate in @($Path, $resolved)) {
    $full = try { [IO.Path]::GetFullPath($candidate) } catch { $candidate }
    foreach ($v in @($env:OneDrive, $env:OneDriveCommercial)) {
      if ($v -and $full.StartsWith(([IO.Path]::GetFullPath($v)), [StringComparison]::OrdinalIgnoreCase)) { return $true }
    }
    if ($full -match '(?i)[\\/](OneDrive|Dropbox|Google ?Drive|iCloud ?Drive)([\\/]|$)') { return $true }
  }
  return $false
}

# ---- the secret store's own location: fixed, outside the repo, outside any worktree, outside OneDrive ----
# LOCALAPPDATA is not covered by OneDrive's Known Folder Move (which only redirects Desktop/Documents/Pictures),
# but a user can still have redirected it by hand, so it is checked the same way as any other path, not assumed.
function Get-SecretStoreRoot {
  [CmdletBinding()] param([string]$Root)
  if ($Root) { return $Root }
  $base = if ($env:LOCALAPPDATA) { $env:LOCALAPPDATA } else { Join-Path $HOME '.local/share' }
  return Join-Path $base 'D2RollCheck\secrets'
}

# Refuses a root inside a git repository (walking up for a .git directory/file -- a file for a worktree or
# submodule), in addition to the synced-directory check: prevents a stray -Root override from landing inside
# this or any other checkout, not only inside OneDrive. Cross-platform; no external dependency.
function Test-PathWalksIntoGitRepo {
  [CmdletBinding()] param([Parameter(Mandatory)][string]$Path)
  $probe = try { [IO.Path]::GetFullPath($Path) } catch { $Path }
  for ($i = 0; $i -lt 64; $i++) {
    if (Test-Path -LiteralPath (Join-Path $probe '.git')) { return $true }
    $parent = Split-Path -Parent $probe
    if (-not $parent -or $parent -eq $probe) { return $false }
    $probe = $parent
  }
  return $false
}
# Checks both the path as given AND its real-path resolution (same reasoning as Test-SyncedDirectoryPath: a
# subst drive or an NTFS junction pointing into a repository would otherwise pass this check on the unresolved
# text alone, even though the bytes actually land inside a git working tree). A resolution failure on an
# existing ancestor is treated the same way as the synced-directory check: refuse, never assume safe.
function Test-InsideGitRepo {
  [CmdletBinding()] param([Parameter(Mandatory)][string]$Path)
  if (Test-PathWalksIntoGitRepo $Path) { return $true }
  $resolved = Resolve-RealPath $Path
  if ($null -eq $resolved) { return $true }
  if ($resolved -ne $Path -and (Test-PathWalksIntoGitRepo $resolved)) { return $true }
  return $false
}

# Verifies (never modifies) that a path is safe to read a secret from: not a reparse point itself (a symlink or
# junction placed at the exact entry path could otherwise silently redirect a read elsewhere after the file was
# legitimately created), and that every Allow ACE it carries -- explicit or inherited -- names only the current
# user, Administrators, or SYSTEM. This checks the EFFECTIVE allowed identities, not only the explicit ones:
# an inherited entry is not exempt just because it came from a parent directory -- if inheritance were ever
# re-enabled on an already-hardened store (reversing Initialize-SecretStore's own /inheritance:r, by a bug or
# by tampering), an unrelated identity could arrive as an inherited grant, and a check that only looked at
# explicit entries would miss it entirely. Checked on both directories and files: confirmed by direct test that
# a file can carry its own distinct, explicit ACE independent of its containing directory's, which an earlier
# version of this function never inspected at all (it returned $true for any non-container item). SYSTEM is in
# the allow-list because it is present via normal inheritance on any ordinary Windows directory (confirmed by
# direct inspection of a plain, never-hardened temp directory) and already has access to the whole machine
# regardless; excluding it would make this function reject completely ordinary, unmodified directories. Deny
# entries and anything not of type Allow are not inspected here (they only remove access, never grant it). On
# a non-Windows platform, or if the path does not exist, this returns $true -- there is nothing to verify yet,
# and Unprotect-D2RCSecret's own platform guard and not-found check run independently either way. Retrieval
# calls this to VERIFY, never to fix -- Initialize-SecretStore (which does fix permissions) is provisioning-only
# and is never called from Unprotect-D2RCSecret.
function Test-SecretEntryPermissionsSafe {
  [CmdletBinding()] param([Parameter(Mandatory)][string]$Path)
  if (-not (Test-D2RCDpapiAvailable)) { return $true }
  if (-not (Test-Path -LiteralPath $Path)) { return $true }
  try {
    $item = Get-Item -LiteralPath $Path -Force
    if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { return $false }
    $acl = Get-Acl -LiteralPath $Path
    $user = "$([Environment]::UserDomainName)\$([Environment]::UserName)"
    $allowed = @($user, 'BUILTIN\Administrators', 'NT AUTHORITY\SYSTEM')
    foreach ($ace in $acl.Access) {
      if ($ace.AccessControlType -eq [Security.AccessControl.AccessControlType]::Allow -and ($allowed -notcontains $ace.IdentityReference.Value)) { return $false }
    }
    return $true
  } catch { return $false }   # never assume safe on an unexpected error inspecting permissions
}

# Creates the store directory if missing and restricts its ACL to EXACTLY the current user plus Administrators --
# /reset first (clears every existing explicit entry, confirmed by direct test: without it, a pre-existing
# explicit grant for an unrelated identity, e.g. "Everyone", survives /inheritance:r + /grant:r untouched, since
# /grant:r only replaces the named identities' own entries, not anyone else's), then /inheritance:r (cuts
# inherited entries), then grants exactly the two identities this store needs. On Windows, if icacls is
# unavailable or fails, this THROWS rather than silently leaving the directory with default/inherited
# permissions -- no ACL enforcement is worse than none claimed. On a non-Windows platform this is a no-op (there
# is no DPAPI secret to protect there regardless; Protect-D2RCSecret and Unprotect-D2RCSecret each refuse before
# reaching DPAPI on that platform, enforced separately, not relied upon here).
function Initialize-SecretStore {
  [CmdletBinding()] param([string]$Root)
  $root = Get-SecretStoreRoot -Root $Root
  if (Test-SyncedDirectoryPath $root) { throw "secret store root is inside a synchronized directory, refusing: $root" }
  if (Test-InsideGitRepo $root) { throw "secret store root is inside a git repository, refusing: $root" }
  if (-not (Test-Path -LiteralPath $root)) { New-Item -ItemType Directory -Path $root -Force | Out-Null }
  if (Test-D2RCDpapiAvailable) {
    if (-not (Get-Command icacls -ErrorAction SilentlyContinue)) { throw "icacls is not available; refusing to use an unhardened secret store directory: $root" }
    & icacls $root /reset | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "icacls /reset failed (exit $LASTEXITCODE): $root" }
    $user = "$([Environment]::UserDomainName)\$([Environment]::UserName)"
    & icacls $root /inheritance:r /grant:r "${user}:(OI)(CI)F" /grant:r 'BUILTIN\Administrators:(OI)(CI)F' | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "icacls failed to restrict the secret store ACL (exit $LASTEXITCODE): $root" }
  }
  return $root
}

# ---- name validation: the only attacker/owner-influenceable input that becomes a filename ----
function Assert-SafeStoreName {
  [CmdletBinding()] param([Parameter(Mandatory)][string]$Name)
  if ($Name -notmatch '^[A-Za-z0-9_.-]{1,80}$') { throw "refused: secret name '$Name' is not a safe identifier (letters, digits, underscore, dot, hyphen only)" }
}

# A build id is owner-supplied (-Build on the command line) and flows into the audit record; constrain it to the
# same shape the rest of this toolchain already accepts (tools/deploy/site-inventory.js's own BUILD_STAMP), so it
# can never carry a newline, quote or control character into the log.
function Assert-SafeBuildId {
  [CmdletBinding()] param([string]$BuildId)
  if ($BuildId -and $BuildId -notmatch '^([0-9a-f]{6,40}(-\d+)?|cloud)$') { throw "refused: build id '$BuildId' is not a plausible build stamp" }
}

function Get-D2RCFingerprint {
  [CmdletBinding()] param([Parameter(Mandatory)][string]$PlainText)
  $bytes = [Text.Encoding]::UTF8.GetBytes($PlainText)
  $hash = [Security.Cryptography.SHA256]::Create().ComputeHash($bytes)
  return ([BitConverter]::ToString($hash) -replace '-', '').Substring(0, 12).ToLower()
}

# ---- audit log: append-only JSON lines, one record per attempt and one per outcome, correlated by id ----
# Exclusive-open with a bounded retry provides the concurrency safety: two processes appending at the same moment
# either interleave at the OS file-handle level (impossible with FileShare.None) or one waits briefly for the
# other, never a torn/interleaved line. Every field is encoded through ConvertTo-Json on a hashtable, never string
# concatenation, so a value that happened to contain a quote or newline cannot forge a second log line.
function Write-D2RCAuditRecord {
  [CmdletBinding()] param(
    [Parameter(Mandatory)][string]$Root,
    [Parameter(Mandatory)][string]$CorrelationId,
    [Parameter(Mandatory)][ValidateSet('attempt', 'success', 'failure')][string]$Phase,
    [Parameter(Mandatory)][string]$SecretName,
    [string]$BuildId = '',
    [string]$Fingerprint = '',
    [string]$Detail = ''
  )
  $record = [ordered]@{
    ts = (Get-Date).ToUniversalTime().ToString('o')
    user = [Environment]::UserName
    domain = [Environment]::UserDomainName
    correlationId = $CorrelationId
    phase = $Phase
    secretName = $SecretName
    buildId = $BuildId
    fingerprint = $Fingerprint
    detail = $Detail
  }
  $line = ($record | ConvertTo-Json -Compress) + "`n"
  $bytes = [Text.Encoding]::UTF8.GetBytes($line)
  $path = Join-Path $Root 'audit.log'
  # The audit log itself is verified -- never modified -- before it is ever opened, reusing the same check
  # Unprotect-D2RCSecret already applies to the store root and the secret entry: an existing audit.log with an
  # unexpected explicit or inherited ACE, or one that is itself a reparse point, is refused rather than opened
  # and appended to, since appending to (or worse, following a reparse point for) a destination that cannot be
  # trusted would make the audit trail itself untrustworthy. A first-time log (the file does not exist yet) is
  # unaffected -- Test-SecretEntryPermissionsSafe already returns $true for a path that does not exist, so the
  # very first write for a freshly provisioned store still creates the file normally, exactly as before.
  if (-not (Test-SecretEntryPermissionsSafe $path)) {
    throw "refused: the audit log itself does not have the expected permissions (unexpected access granted, or it is a reparse point), refusing to append to it: $path"
  }
  $deadline = (Get-Date).AddSeconds(2)
  $lastErr = $null
  while ((Get-Date) -lt $deadline) {
    try {
      $fs = [IO.File]::Open($path, [IO.FileMode]::Append, [IO.FileAccess]::Write, [IO.FileShare]::None)
      try { $fs.Write($bytes, 0, $bytes.Length); $fs.Flush($true) } finally { $fs.Dispose() }
      return
    } catch { $lastErr = $_; Start-Sleep -Milliseconds 25 }
  }
  throw "audit log could not be written (fail closed; nothing retrieved): $($lastErr.Exception.Message)"
}

# ---- store (owner-run, interactive provisioning only -- never called from the automated retrieval path) ----
function Protect-D2RCSecret {
  # Fails closed before touching anything else: Export-Clixml's SecureString serialization is DPAPI on Windows,
  # but on a non-Windows platform PowerShell silently falls back to a weaker, reversible encoding (documented
  # PowerShell behavior, not DPAPI) -- using that for a real secret would be a confidentiality regression wearing
  # the same function name. Refused unconditionally here, before Initialize-SecretStore or any file is touched.
  [CmdletBinding()] param(
    [Parameter(Mandatory)][string]$Name,
    [Parameter(Mandatory)][Security.SecureString]$Value,
    [string]$Root
  )
  if (-not (Test-D2RCDpapiAvailable)) { throw 'refused: DPAPI is only available on Windows; this platform has no equivalent, and Export-Clixml''s own fallback here is not real confidentiality. Nothing was stored.' }
  Assert-SafeStoreName $Name
  $root = Initialize-SecretStore -Root $Root
  $path = Join-Path $root ("$Name.secret.xml")
  $Value | Export-Clixml -LiteralPath $path
  return $path
}

# ---- retrieve: the audited path. Returns a SecureString, matching what Read-Host -AsSecureString returned, so
# the caller's own existing fingerprint check and scrubbing discipline do not need to change at all. ----
function Unprotect-D2RCSecret {
  [CmdletBinding()] param(
    [Parameter(Mandatory)][string]$Name,
    [string]$BuildId = '',
    [string]$Root,
    # Fingerprints are not secret in this project's own convention, but M17's authorization asks for them to be
    # used "only where appropriate" -- opt in per call rather than recording one for every secret by default.
    [switch]$LogFingerprint
  )
  Assert-SafeStoreName $Name
  Assert-SafeBuildId $BuildId
  $root = Get-SecretStoreRoot -Root $Root
  if (Test-SyncedDirectoryPath $root) { throw "refused: the secret store root is inside a synchronized directory: $root" }
  if (Test-InsideGitRepo $root) { throw "refused: the secret store root is inside a git repository: $root" }
  # Permissions and entry type are verified on the root BEFORE anything is written to it, including the audit
  # attempt record below -- never modifies anything (Initialize-SecretStore, which does, is provisioning-only
  # and is not called from this function). If the root itself has unexpected access granted, or is a reparse
  # point, writing an audit record into it would be writing into a destination that cannot be trusted; this
  # throws directly, with no audit record attempted at all, rather than writing (or attempting to write) a
  # failure record to a destination this very check just found unsafe. This is the one path in this function
  # with no corresponding audit record, and it is deliberate, not an oversight: the audit log's own integrity
  # depends on the store root being safe first.
  if (-not (Test-SecretEntryPermissionsSafe $root)) {
    throw "refused: the secret store root does not have the expected permissions (unexpected access granted, or the directory itself is a reparse point): $root"
  }
  $correlationId = [Guid]::NewGuid().ToString()
  # Fail closed: the attempt record is written BEFORE anything is decrypted. If this throws, nothing further runs.
  Write-D2RCAuditRecord -Root $root -CorrelationId $correlationId -Phase attempt -SecretName $Name -BuildId $BuildId

  $path = Join-Path $root ("$Name.secret.xml")
  $secure = $null
  $bstr = [IntPtr]::Zero
  $fp = ''
  try {
    if (-not (Test-Path -LiteralPath $path)) {
      Write-D2RCAuditRecord -Root $root -CorrelationId $correlationId -Phase failure -SecretName $Name -BuildId $BuildId -Detail 'not found'
      throw "refused: no stored secret named '$Name' at $path"
    }
    # Fails closed before the actual decrypt attempt: see Protect-D2RCSecret's own guard for why. Placed after
    # the file-existence check above (that check needs no DPAPI and is useful on any platform), but before
    # Import-Clixml is ever called, so a non-Windows platform never reaches even an attempted decrypt.
    if (-not (Test-D2RCDpapiAvailable)) {
      Write-D2RCAuditRecord -Root $root -CorrelationId $correlationId -Phase failure -SecretName $Name -BuildId $BuildId -Detail 'refused: DPAPI unavailable on this platform'
      throw 'refused: DPAPI is only available on Windows; this platform has no equivalent confidentiality. Nothing was decrypted.'
    }
    # The entry file's own permissions and type are verified here too, every retrieval (the root was already
    # verified above, before the attempt record was written). A reparse point placed exactly at the entry path
    # could otherwise silently redirect this read to attacker-controlled content after the real file was created.
    if (-not (Test-SecretEntryPermissionsSafe $path)) {
      Write-D2RCAuditRecord -Root $root -CorrelationId $correlationId -Phase failure -SecretName $Name -BuildId $BuildId -Detail 'refused: the stored entry is a reparse point'
      throw "refused: stored secret '$Name' is a reparse point (symlink or junction), not a plain file -- refusing to follow it"
    }
    try { $secure = Import-Clixml -LiteralPath $path }
    catch {
      # Confirmed by direct test: a malformed CliXml file's own XmlException.Message can echo content from the
      # file itself (an inner tag name, in the reproduced case) -- the exception's .NET TYPE NAME is used here
      # instead of its Message text, so nothing from the file's own content ever reaches this thrown message,
      # the audit log, or any caller's stdout/stderr.
      $exType = try { $_.Exception.GetType().Name } catch { 'Exception' }
      Write-D2RCAuditRecord -Root $root -CorrelationId $correlationId -Phase failure -SecretName $Name -BuildId $BuildId -Detail 'unreadable or corrupt (decrypt failed -- this is also the observable shape of a wrong-identity read, since DPAPI ties the value to the account and machine that stored it)'
      throw "refused: stored secret '$Name' could not be read or decrypted ($exType)"
    }
    # Import-Clixml deserializes whatever type the file's own XML declares; a tampered or corrupted file could in
    # principle declare something other than a SecureString. Reject anything else explicitly, with a sanitized
    # message that never echoes the deserialized object's own content.
    if ($secure -isnot [Security.SecureString]) {
      $badType = try { $secure.GetType().FullName } catch { 'unknown' }
      $secure = $null
      Write-D2RCAuditRecord -Root $root -CorrelationId $correlationId -Phase failure -SecretName $Name -BuildId $BuildId -Detail 'stored file did not deserialize to a SecureString'
      throw "refused: stored secret '$Name' did not deserialize to a SecureString (got $badType) -- treated as corrupt, not used"
    }
    if ($secure.Length -eq 0) {
      Write-D2RCAuditRecord -Root $root -CorrelationId $correlationId -Phase failure -SecretName $Name -BuildId $BuildId -Detail 'empty'
      throw "refused: stored secret '$Name' is empty"
    }
    # Transient plaintext exists only long enough to compute a non-reversible fingerprint for the audit record
    # (fingerprints are not secret in this project's own convention -- see CLAUDE.md's key-fingerprint table).
    $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
    $plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
    $fp = Get-D2RCFingerprint $plain
    $plain = $null
  } catch {
    if ($secure -and $secure -is [Security.SecureString]) { $secure.Dispose() }
    $secure = $null
    throw   # the BSTR, if any was allocated, is freed exactly once below, in finally
  } finally {
    if ($bstr -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr); $bstr = [IntPtr]::Zero }
  }

  # The completion record must itself be written before the value is handed back. If it cannot be written,
  # the retrieval is aborted here -- the caller gets nothing, even though decryption technically succeeded.
  try {
    $fpToLog = if ($LogFingerprint) { $fp } else { '' }
    Write-D2RCAuditRecord -Root $root -CorrelationId $correlationId -Phase success -SecretName $Name -BuildId $BuildId -Fingerprint $fpToLog
  } catch {
    if ($secure) { $secure.Dispose() }
    $secure = $null
    throw "refused: retrieval succeeded but its completion could not be audited, so nothing is returned: $($_.Exception.Message)"
  }
  return $secure
}

Export-ModuleMember -Function Test-D2RCDpapiAvailable, Test-SyncedDirectoryPath, Resolve-RealPath, Resolve-RealHandlePath, Test-InsideGitRepo, Test-SecretEntryPermissionsSafe, Get-SecretStoreRoot, Initialize-SecretStore, Assert-SafeStoreName, Assert-SafeBuildId, Get-D2RCFingerprint, Write-D2RCAuditRecord, Protect-D2RCSecret, Unprotect-D2RCSecret
