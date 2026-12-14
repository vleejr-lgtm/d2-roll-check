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
function Resolve-RealPath {
  [CmdletBinding()] param([Parameter(Mandatory)][string]$Path)
  try {
    if (-not (Test-Path -LiteralPath $Path)) { return $Path }   # cannot open a handle to something not there yet
    if (-not (Get-Command Add-Type -ErrorAction SilentlyContinue) -or -not ([System.Management.Automation.PSTypeName]'D2RC.Win32Path').Type) { return $Path }
    $FILE_FLAG_BACKUP_SEMANTICS = 0x02000000; $GENERIC_READ = 0x80000000; $OPEN_EXISTING = 3
    $h = [D2RC.Win32Path]::CreateFile($Path, 0, 7, [IntPtr]::Zero, $OPEN_EXISTING, $FILE_FLAG_BACKUP_SEMANTICS, [IntPtr]::Zero)
    if (-not $h -or $h.IsInvalid) { return $Path }
    try {
      $sb = New-Object System.Text.StringBuilder 4096
      $n = [D2RC.Win32Path]::GetFinalPathNameByHandle($h, $sb, 4096, 0)
      if ($n -eq 0) { return $Path }
      $resolved = $sb.ToString() -replace '^\\\\\?\\', ''
      return $resolved
    } finally { $h.Dispose() }
  } catch { return $Path }   # never throw from a path-safety check; fall back to the unresolved text, still checked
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
  foreach ($candidate in @($Path, (Resolve-RealPath $Path))) {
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

# Creates the store directory if missing and restricts its ACL to the current user plus Administrators,
# removing inherited broader permissions. Windows-only (icacls); on other platforms this is a no-op with a note,
# since the cross-platform tests never store a real secret outside a throwaway temp directory of their own.
function Initialize-SecretStore {
  [CmdletBinding()] param([string]$Root)
  $root = Get-SecretStoreRoot -Root $Root
  if (Test-SyncedDirectoryPath $root) { throw "secret store root is inside a synchronized directory, refusing: $root" }
  if (-not (Test-Path -LiteralPath $root)) { New-Item -ItemType Directory -Path $root -Force | Out-Null }
  $onWindowsPlatform = ($PSVersionTable.PSVersion.Major -lt 6) -or ($env:OS -eq "Windows_NT")
  if ($onWindowsPlatform -and (Get-Command icacls -ErrorAction SilentlyContinue)) {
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
  [CmdletBinding()] param(
    [Parameter(Mandatory)][string]$Name,
    [Parameter(Mandatory)][Security.SecureString]$Value,
    [string]$Root
  )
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
    try { $secure = Import-Clixml -LiteralPath $path }
    catch {
      Write-D2RCAuditRecord -Root $root -CorrelationId $correlationId -Phase failure -SecretName $Name -BuildId $BuildId -Detail 'unreadable or corrupt (decrypt failed -- this is also the observable shape of a wrong-identity read, since DPAPI ties the value to the account and machine that stored it)'
      throw "refused: stored secret '$Name' could not be read or decrypted: $($_.Exception.Message)"
    }
    if (-not $secure -or $secure.Length -eq 0) {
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

Export-ModuleMember -Function Test-SyncedDirectoryPath, Resolve-RealPath, Get-SecretStoreRoot, Initialize-SecretStore, Assert-SafeStoreName, Assert-SafeBuildId, Get-D2RCFingerprint, Write-D2RCAuditRecord, Protect-D2RCSecret, Unprotect-D2RCSecret
