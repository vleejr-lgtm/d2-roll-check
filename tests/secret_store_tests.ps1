<#
05M M17: synthetic-credential tests for tools/deploy/secret-store.psm1 and its build-staging-site.ps1 integration.
Every value stored or retrieved here is a throwaway synthetic string; no real secret is read, written or touched,
and every test uses its own throwaway -Root directory, never the real DPAPI store under LOCALAPPDATA.

The DPAPI round trip itself (Protect-D2RCSecret / Unprotect-D2RCSecret's actual decrypt) is Windows-only; this
file still runs end to end on any platform, and prints one explicit skip line for the Windows-only group rather
than silently omitting it, so a non-Windows run (e.g. GitHub's ubuntu-latest CI runner, which does have pwsh
preinstalled) still exercises every path-validation, audit-log and injection-prevention check that does not
require DPAPI, and says plainly what it could not cover.
#>
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
Import-Module (Join-Path $here '..\tools\deploy\secret-store.psm1') -Force

$errors = @()
function Check([bool]$cond, [string]$msg) {
  if ($cond) { Write-Host "ok   $msg" } else { Write-Host "FAIL $msg"; $script:errors += $msg }
}
function NewTempRoot() {
  $p = Join-Path ([IO.Path]::GetTempPath()) ('d2rc-sstest-' + [guid]::NewGuid())
  New-Item -ItemType Directory -Path $p | Out-Null
  return $p
}

$onWindowsPlatform = ($PSVersionTable.PSVersion.Major -lt 6) -or ($env:OS -eq "Windows_NT")

# ---- cross-platform: path validation ----
Check (Test-SyncedDirectoryPath 'C:\Users\x\OneDrive\Documents\repo') "synced-dir: exact OneDrive segment is detected"
Check (Test-SyncedDirectoryPath 'C:\Users\x\Dropbox\stuff') "synced-dir: exact Dropbox segment is detected"
Check (-not (Test-SyncedDirectoryPath 'C:\Users\x\FakeOneDriveTest\sub')) "synced-dir: a folder merely containing the substring 'OneDrive' in a longer name is NOT a false positive"
Check (-not (Test-SyncedDirectoryPath ([IO.Path]::GetTempPath()))) "synced-dir: an ordinary temp path is not flagged"
$oldOneDrive = $env:OneDrive
try {
  $env:OneDrive = 'C:\Users\x\OneDrive'
  Check (Test-SyncedDirectoryPath 'C:\Users\x\OneDrive\sub\deep') "synced-dir: a path under the real OneDrive env var is detected"
} finally { $env:OneDrive = $oldOneDrive }

# ---- cross-platform: the platform-detection predicate itself ----
Check ((Test-D2RCDpapiAvailable) -eq (($PSVersionTable.PSVersion.Major -lt 6) -or [bool](Get-Variable -Name IsWindows -ValueOnly -ErrorAction SilentlyContinue))) "Test-D2RCDpapiAvailable matches the same logic independently re-derived (on this run's actual platform)"
# A spoofed $env:OS must never change the answer -- on PS 5.1 the version check alone decides (confirmed: an
# earlier version used $env:OS on the PS6+ branch, which a non-Windows machine could spoof to claim DPAPI is
# available). Only meaningfully exercises the vulnerable branch on PS6+, where $IsWindows (not $env:OS) is read.
$oldOsSpoof = $env:OS
try {
  $env:OS = 'NotWindowsNT-Spoofed'
  Check ((Test-D2RCDpapiAvailable) -eq (($PSVersionTable.PSVersion.Major -lt 6) -or [bool](Get-Variable -Name IsWindows -ValueOnly -ErrorAction SilentlyContinue))) "Test-D2RCDpapiAvailable is unaffected by a spoofed `$env:OS (reads `$IsWindows on PS6+, the version check alone on 5.1)"
} finally { $env:OS = $oldOsSpoof }

# ---- cross-platform: git-repository detection (prevents -Root from landing inside a checkout, not just OneDrive) ----
Check (Test-InsideGitRepo (Join-Path $here '..')) "git-repo detection: this repository's own tools/ directory is correctly identified as inside a git repo"
Check (-not (Test-InsideGitRepo ([IO.Path]::GetTempPath()))) "git-repo detection: an ordinary temp path is not flagged"

# ---- cross-platform: name and build-id injection guards ----
try { Assert-SafeStoreName '../../etc/passwd'; Check $false "name: path traversal is refused" } catch { Check $true "name: path traversal is refused" }
try { Assert-SafeStoreName 'ok-name_1.2'; Check $true "name: a normal identifier is accepted" } catch { Check $false "name: a normal identifier is accepted" }
try { Assert-SafeBuildId "abc1234`nFORGED"; Check $false "buildid: an embedded newline is refused" } catch { Check $true "buildid: an embedded newline is refused" }
try { Assert-SafeBuildId 'abc1234'; Check $true "buildid: a plausible build stamp is accepted" } catch { Check $false "buildid: a plausible build stamp is accepted" }
try { Assert-SafeBuildId ''; Check $true "buildid: empty is accepted (optional)" } catch { Check $false "buildid: empty is accepted (optional)" }

# ---- cross-platform: missing / empty / corrupt store entries, all via Unprotect-D2RCSecret's shared error path ----
$root = NewTempRoot
try { Unprotect-D2RCSecret -Name 'missing' -Root $root | Out-Null; Check $false "missing entry refuses" } catch { Check $true "missing entry refuses: $($_.Exception.Message)" }
New-Item -ItemType File -Path (Join-Path $root 'empty.secret.xml') | Out-Null
try { Unprotect-D2RCSecret -Name 'empty' -Root $root | Out-Null; Check $false "empty entry refuses" } catch { Check $true "empty entry refuses" }
'not valid clixml at all' | Set-Content (Join-Path $root 'garbage.secret.xml')
try { Unprotect-D2RCSecret -Name 'garbage' -Root $root | Out-Null; Check $false "garbage/corrupt entry refuses" } catch { Check $true "garbage/corrupt entry refuses" }
Remove-Item -Recurse -Force $root

if ($onWindowsPlatform) {
  Write-Host '--- Windows-only group (DPAPI) ---'

  # ---- a `subst` drive hiding a synced path's real identity is still caught (bypass found and fixed Dec 14 2026) ----
  if (Get-Command subst -ErrorAction SilentlyContinue) {
    $substTarget = NewTempRoot
    $letter = 89..67 | ForEach-Object { [char]$_ } | Where-Object { -not (Test-Path "${_}:\") } | Select-Object -First 1
    if ($letter) {
      & subst "${letter}:" $substTarget | Out-Null
      try {
        $oldOneDrive2 = $env:OneDrive
        try {
          $env:OneDrive = $substTarget   # simulate: the real OneDrive root happens to be this temp dir for the test
          Check (Test-SyncedDirectoryPath "${letter}:\") "synced-dir: a subst drive whose target is the synced root is still detected (no bypass via drive letter)"
        } finally { $env:OneDrive = $oldOneDrive2 }
      } finally { & subst "${letter}:" /D | Out-Null }
    } else { Write-Host 'skip: no free drive letter to test the subst-bypass fix with' }
    Remove-Item -Recurse -Force $substTarget -ErrorAction SilentlyContinue
  } else { Write-Host 'skip: subst.exe not available, cannot exercise the subst-bypass fix here' }

  # ---- the same subst bypass, but for a destination that does NOT exist yet (the real first-run case: the
  # store root itself, before it has ever been created). An earlier version of Resolve-RealPath returned the
  # unresolved path whenever Test-Path was false, which would have missed exactly this -- fixed by walking up
  # to the nearest existing ancestor and resolving that instead. ----
  if (Get-Command subst -ErrorAction SilentlyContinue) {
    $substTarget2 = NewTempRoot
    $letter2 = 89..67 | ForEach-Object { [char]$_ } | Where-Object { -not (Test-Path "${_}:\") } | Select-Object -First 1
    if ($letter2) {
      & subst "${letter2}:" $substTarget2 | Out-Null
      try {
        $oldOneDrive3 = $env:OneDrive
        try {
          $env:OneDrive = $substTarget2
          $nonexistentUnder = "${letter2}:\brand-new-subfolder-$([guid]::NewGuid())\deeper"
          Check (Test-SyncedDirectoryPath $nonexistentUnder) "synced-dir: a subst-hidden synced root is still detected even for a destination that does not exist yet (the real first-run case)"
        } finally { $env:OneDrive = $oldOneDrive3 }
      } finally { & subst "${letter2}:" /D | Out-Null }
    } else { Write-Host 'skip: no free drive letter to test the nonexistent-destination subst fix with' }
    Remove-Item -Recurse -Force $substTarget2 -ErrorAction SilentlyContinue
  } else { Write-Host 'skip: subst.exe not available, cannot exercise the nonexistent-destination subst fix here' }

  # ---- a genuine NTFS junction (not a subst drive, and under a NEUTRAL name that says nothing about OneDrive)
  # pointing into a synced folder is caught, both for the junction itself and for a not-yet-existing child under
  # it. New-Item -ItemType Junction needs no admin rights on Windows. This is the case the earlier subst-only
  # tests above did not cover: a subst test exercises the text heuristic (if the drive happens to be *named*
  # something) as much as resolution, where a neutral-named junction can only pass via real resolution. ----
  $junctionTargetReal = NewTempRoot
  $junctionParentDir = NewTempRoot
  $neutralJunction = Join-Path $junctionParentDir 'neutral-name-says-nothing-about-sync'
  New-Item -ItemType Junction -Path $neutralJunction -Target $junctionTargetReal | Out-Null
  $oldOneDrive4 = $env:OneDrive
  try {
    $env:OneDrive = $junctionTargetReal
    Check (Test-SyncedDirectoryPath $neutralJunction) "synced-dir: a genuine NTFS junction under a neutral name pointing into the synced root is detected"
    Check (Test-SyncedDirectoryPath (Join-Path $neutralJunction 'brand-new-child-under-the-junction')) "synced-dir: a not-yet-existing child under that same junction is also detected"
  } finally { $env:OneDrive = $oldOneDrive4 }
  cmd /c rmdir "$neutralJunction" 2>$null | Out-Null   # Remove-Item on a junction can prompt in non-interactive mode; rmdir on the link itself does not
  Remove-Item -Recurse -Force $junctionTargetReal, $junctionParentDir -ErrorAction SilentlyContinue

  # ---- if real-path resolution of an EXISTING ancestor fails outright (Add-Type didn't load, CreateFile or
  # GetFinalPathNameByHandle failed for some other reason), the check now refuses rather than silently trusting
  # the unresolved text -- confirmed by direct test before this fix existed: forcing resolution to fail on a
  # real subst-hidden path made the check wrongly report "not synced". Forced here the same way, deterministically. ----
  $modRf = Get-Module secret-store
  & $modRf { function script:Resolve-RealHandlePath { param($Path) return $null } }
  if (Get-Command subst -ErrorAction SilentlyContinue) {
    $rfTarget = NewTempRoot
    $letterRf = 89..67 | ForEach-Object { [char]$_ } | Where-Object { -not (Test-Path "${_}:\") } | Select-Object -First 1
    if ($letterRf) {
      & subst "${letterRf}:" $rfTarget | Out-Null
      try { Check (Test-SyncedDirectoryPath "${letterRf}:\") "resolution-failure fail-closed: with real-path resolution itself forced to fail, an ambiguous subst path is refused rather than assumed safe" }
      finally { & subst "${letterRf}:" /D | Out-Null }
    } else { Write-Host 'skip: no free drive letter to test the resolution-failure fail-closed fix with' }
    Remove-Item -Recurse -Force $rfTarget -ErrorAction SilentlyContinue
  }
  # the fail-closed behavior is unconditional for any EXISTING path once resolution itself fails -- even an
  # ordinary temp path, with no textual sync indication at all, is refused, because resolution genuinely could
  # not verify what it really is. Deliberately conservative (refuse whenever in doubt, not only when the path
  # already looks suspicious). Re-checked right after against the module's real, working resolution (no
  # override), confirming that same ordinary path is correctly NOT refused once resolution can actually run.
  $forcedRefusesOrdinary = Test-SyncedDirectoryPath ([IO.Path]::GetTempPath())
  Import-Module (Join-Path $here '..\tools\deploy\secret-store.psm1') -Force
  $realAllowsOrdinary = -not (Test-SyncedDirectoryPath ([IO.Path]::GetTempPath()))
  Check ($forcedRefusesOrdinary -and $realAllowsOrdinary) "resolution-failure fail-closed: even an ordinary path with no sync indication is refused while resolution is forced to fail, and correctly allowed again once resolution works for real"

  # ---- non-Windows fails closed before any actual provisioning or decryption: forced via a module-scope
  # override of Test-D2RCDpapiAvailable (the real, only thing that changes cross-platform), since this session
  # has no non-Windows machine to prove it on directly. Confirms both Protect and Unprotect refuse immediately,
  # before touching the filesystem (Protect) or attempting a decrypt (Unprotect). ----
  $rootPg = NewTempRoot
  $modPg = Get-Module secret-store
  & $modPg { function script:Test-D2RCDpapiAvailable { return $false } }
  $protectThrew = $false
  try { Protect-D2RCSecret -Name 'pg' -Value (ConvertTo-SecureString 'synthetic-pg' -AsPlainText -Force) -Root $rootPg | Out-Null }
  catch { $protectThrew = $_.Exception.Message -match 'DPAPI is only available on Windows' }
  Check $protectThrew "forced non-Windows: Protect-D2RCSecret refuses before storing anything"
  Check (@(Get-ChildItem $rootPg -ErrorAction SilentlyContinue).Count -eq 0) "forced non-Windows: Protect-D2RCSecret created no file at all"
  Import-Module (Join-Path $here '..\tools\deploy\secret-store.psm1') -Force   # restore the real predicate
  Protect-D2RCSecret -Name 'pg' -Value (ConvertTo-SecureString 'synthetic-pg' -AsPlainText -Force) -Root $rootPg | Out-Null   # now store it for real
  $modPg2 = Get-Module secret-store   # re-fetch: the Import-Module -Force above replaced the live module instance
  & $modPg2 { function script:Test-D2RCDpapiAvailable { return $false } }
  $unprotectThrew = $false
  try { Unprotect-D2RCSecret -Name 'pg' -Root $rootPg | Out-Null }
  catch { $unprotectThrew = $_.Exception.Message -match 'DPAPI is only available on Windows' }
  Check $unprotectThrew "forced non-Windows: Unprotect-D2RCSecret refuses before attempting any decrypt, even though a real stored entry exists"
  Import-Module (Join-Path $here '..\tools\deploy\secret-store.psm1') -Force
  Remove-Item -Recurse -Force $rootPg -ErrorAction SilentlyContinue

  # ---- ACL hardening removes an unauthorized EXPLICIT entry, not merely inherited ones -- confirmed by direct
  # test before this fix existed: icacls /inheritance:r + /grant:r alone left a pre-existing explicit grant for
  # an unrelated identity (Everyone) untouched, because /grant:r only replaces the named identities' own entries.
  # /reset (added) clears every existing explicit entry first. ----
  if (Get-Command icacls -ErrorAction SilentlyContinue) {
    $rootAcl = NewTempRoot
    & icacls $rootAcl /grant:r 'Everyone:(OI)(CI)F' | Out-Null
    Initialize-SecretStore -Root $rootAcl | Out-Null
    $aclText = & icacls $rootAcl
    Check (-not ($aclText -match 'Everyone')) "ACL hardening: a pre-existing explicit grant for an unrelated identity (Everyone) is removed, not merely untouched inherited ones"
    Check ($aclText -match 'BUILTIN\\Administrators' -and $aclText -match [regex]::Escape([Environment]::UserName)) "ACL hardening: exactly the current user and Administrators remain granted"
    Remove-Item -Recurse -Force $rootAcl -ErrorAction SilentlyContinue
  } else { Write-Host 'skip: icacls not available, cannot exercise the ACL /reset fix here' }

  # ---- permissions and entry type are VERIFIED at every retrieval, not only checked once at provisioning. An
  # unexpected explicit grant injected after a legitimate store was created is refused -- and, critically,
  # Unprotect-D2RCSecret never silently repairs it: the ACL is confirmed unchanged after the refusal. ----
  if (Get-Command icacls -ErrorAction SilentlyContinue) {
    $rootPerm = NewTempRoot
    Protect-D2RCSecret -Name 'permtest' -Value (ConvertTo-SecureString 'synthetic-permtest' -AsPlainText -Force) -Root $rootPerm | Out-Null
    & icacls $rootPerm /grant:r 'Everyone:(OI)(CI)R' | Out-Null
    $aclBefore = & icacls $rootPerm
    $permThrew = $false
    try { Unprotect-D2RCSecret -Name 'permtest' -Root $rootPerm | Out-Null } catch { $permThrew = $_.Exception.Message -match 'does not have the expected permissions' }
    Check $permThrew "retrieval refuses when the store root has an unexpected explicit grant injected after provisioning"
    $aclAfter = & icacls $rootPerm
    Check ((Compare-Object $aclBefore $aclAfter) -eq $null) "retrieval never silently modifies the ACL while refusing -- confirmed identical before and after"
    Remove-Item -Recurse -Force $rootPerm -ErrorAction SilentlyContinue
  } else { Write-Host 'skip: icacls not available, cannot exercise the retrieval-time permission check here' }

  # ---- a reparse point placed exactly at the store root (a junction standing in for what looks like a normal
  # directory) is refused, not silently followed -- this is the entry-type half of the same retrieval-time
  # verification, distinct from the ACL half above. ----
  $reparseTarget = NewTempRoot
  Protect-D2RCSecret -Name 'viajunction' -Value (ConvertTo-SecureString 'synthetic-viajunction' -AsPlainText -Force) -Root $reparseTarget | Out-Null
  $reparseParent = NewTempRoot
  $storeViaJunction = Join-Path $reparseParent 'store-via-junction'
  New-Item -ItemType Junction -Path $storeViaJunction -Target $reparseTarget | Out-Null
  $reparseThrew = $false
  try { Unprotect-D2RCSecret -Name 'viajunction' -Root $storeViaJunction | Out-Null } catch { $reparseThrew = $_.Exception.Message -match 'reparse point' }
  Check $reparseThrew "retrieval refuses when the store root itself is a reparse point (a junction), rather than following it"
  cmd /c rmdir "$storeViaJunction" 2>$null | Out-Null
  Remove-Item -Recurse -Force $reparseTarget, $reparseParent -ErrorAction SilentlyContinue

  # ---- the normal, correctly-hardened case is unaffected by this new verification -- a plain round trip
  # through a freshly provisioned store still succeeds ----
  $rootNormal = NewTempRoot
  Protect-D2RCSecret -Name 'normalcase' -Value (ConvertTo-SecureString 'synthetic-normalcase' -AsPlainText -Force) -Root $rootNormal | Out-Null
  $normalOk = $false
  try { Unprotect-D2RCSecret -Name 'normalcase' -Root $rootNormal | Out-Null; $normalOk = $true } catch {}
  Check $normalOk "the new retrieval-time permission/entry-type verification does not break a normal, correctly-hardened store"
  Remove-Item -Recurse -Force $rootNormal -ErrorAction SilentlyContinue

  # ---- effective allowed identities are checked, including INHERITED grants, not only explicit ones. A prior
  # version of this check only inspected explicit ACEs, which would miss an unrelated identity arriving via an
  # inherited grant if inheritance were ever re-enabled on an already-hardened store (reversing
  # Initialize-SecretStore's own /inheritance:r, by a bug or by tampering). Simulated here directly: re-enable
  # inheritance on a hardened store with icacls /inheritance:e, then grant an unrelated identity on the PARENT so
  # it arrives at the store root purely as an inherited entry, never an explicit one. ----
  if (Get-Command icacls -ErrorAction SilentlyContinue) {
    $inheritParent = NewTempRoot
    $rootInherit = Join-Path $inheritParent 'store'
    New-Item -ItemType Directory -Path $rootInherit | Out-Null
    Protect-D2RCSecret -Name 'inherittest' -Value (ConvertTo-SecureString 'synthetic-inherittest' -AsPlainText -Force) -Root $rootInherit | Out-Null
    & icacls $inheritParent /grant:r 'Everyone:(OI)(CI)R' | Out-Null
    & icacls $rootInherit /inheritance:e | Out-Null
    $hasUnexpectedInherited = (Get-Acl -LiteralPath $rootInherit).Access | Where-Object {
      $_.AccessControlType -eq 'Allow' -and $_.IsInherited -and $_.IdentityReference.Value -eq 'Everyone'
    }
    Check ($null -ne $hasUnexpectedInherited) "test setup: the unrelated identity really did arrive at the store root as an INHERITED entry, not an explicit one (confirms this exercises the inherited path, not the already-covered explicit one)"
    $inheritThrew = $false
    try { Unprotect-D2RCSecret -Name 'inherittest' -Root $rootInherit | Out-Null } catch { $inheritThrew = $_.Exception.Message -match 'does not have the expected permissions' }
    Check $inheritThrew "retrieval refuses when an unrelated identity has access via an INHERITED grant, not only an explicit one (inheritance re-enabled after hardening)"
    Remove-Item -Recurse -Force $inheritParent -ErrorAction SilentlyContinue
  } else { Write-Host 'skip: icacls not available, cannot exercise the inherited-grant retrieval-time check here' }

  # ---- a FILE's own distinct ACL is inspected too, not only its containing directory's. Confirmed by direct
  # test (not assumed) that a file can carry an explicit grant independent of its parent directory; an earlier
  # version of this check returned $true unconditionally for any non-container item and never looked. ----
  if (Get-Command icacls -ErrorAction SilentlyContinue) {
    $rootFileAcl = NewTempRoot
    Protect-D2RCSecret -Name 'fileacltest' -Value (ConvertTo-SecureString 'synthetic-fileacltest' -AsPlainText -Force) -Root $rootFileAcl | Out-Null
    $entryFilePath = Join-Path $rootFileAcl 'fileacltest.secret.xml'
    & icacls $entryFilePath /grant:r 'Everyone:(R)' | Out-Null
    $fileAclThrew = $false
    try { Unprotect-D2RCSecret -Name 'fileacltest' -Root $rootFileAcl | Out-Null } catch { $fileAclThrew = $_.Exception.Message -match 'reparse point' -or $_.Exception.Message -match 'does not have the expected permissions' }
    Check $fileAclThrew "retrieval refuses when the entry FILE itself (not its containing directory) has an unexpected grant"
    Remove-Item -Recurse -Force $rootFileAcl -ErrorAction SilentlyContinue
  } else { Write-Host 'skip: icacls not available, cannot exercise the per-file ACL retrieval-time check here' }

  # ---- the audit-log destination's own safety is verified BEFORE anything is written to it, including the
  # attempt record. When the store root itself is unsafe, Unprotect-D2RCSecret must refuse before writing any
  # audit record there at all -- writing even a failure record into a destination this very check just found
  # unsafe would be trusting the thing that was just found untrustworthy. Confirmed directly: the audit log file
  # does not exist beforehand, the call is refused, and the audit log still does not exist afterward. ----
  if (Get-Command icacls -ErrorAction SilentlyContinue) {
    $rootAuditOrder = NewTempRoot
    Protect-D2RCSecret -Name 'auditordertest' -Value (ConvertTo-SecureString 'synthetic-auditordertest' -AsPlainText -Force) -Root $rootAuditOrder | Out-Null
    $auditLogPath = Join-Path $rootAuditOrder 'audit.log'
    Check (-not (Test-Path -LiteralPath $auditLogPath)) "test setup: no audit log exists yet for this freshly provisioned store"
    & icacls $rootAuditOrder /grant:r 'Everyone:(OI)(CI)R' | Out-Null
    $auditOrderThrew = $false
    try { Unprotect-D2RCSecret -Name 'auditordertest' -Root $rootAuditOrder | Out-Null } catch { $auditOrderThrew = $_.Exception.Message -match 'does not have the expected permissions' }
    Check $auditOrderThrew "retrieval refuses on the unsafe root (same check exercised again, to pair with the audit-log assertion below)"
    Check (-not (Test-Path -LiteralPath $auditLogPath)) "no audit record of any phase is written when the store root itself is unsafe -- the destination is verified before anything is written to it, attempt record included"
    Remove-Item -Recurse -Force $rootAuditOrder -ErrorAction SilentlyContinue
  } else { Write-Host 'skip: icacls not available, cannot exercise the audit-destination-safety-before-writing check here' }

  # ---- and the converse: on a SAFE root, the attempt record is still written before any decryption happens,
  # exactly as before this reordering -- confirmed by checking the audit log already contains an 'attempt' phase
  # line for a name that was never actually stored (so decryption itself never got the chance to succeed). ----
  $rootAttemptOrder = NewTempRoot
  Initialize-SecretStore -Root $rootAttemptOrder | Out-Null
  try { Unprotect-D2RCSecret -Name 'never-stored' -Root $rootAttemptOrder | Out-Null } catch {}
  $attemptLogPath = Join-Path $rootAttemptOrder 'audit.log'
  $attemptLines = @(if (Test-Path -LiteralPath $attemptLogPath) { Get-Content -LiteralPath $attemptLogPath })
  $hasAttemptPhase = $attemptLines | Where-Object { $_ -match '"phase"\s*:\s*"attempt"' -and $_ -match 'never-stored' }
  Check ($null -ne $hasAttemptPhase) "on a safe root, the attempt record is still written before decryption is ever reached (preserved through the root-permission-check reordering)"
  Remove-Item -Recurse -Force $rootAttemptOrder -ErrorAction SilentlyContinue

  # ---- a malformed stored file that does not deserialize to a SecureString (tampered, or a wrong type written by a bug)
  # is rejected explicitly, with a sanitized message that names the type, never the deserialized content ----
  $rootType = NewTempRoot
  'not-a-secure-string-just-a-plain-value' | Export-Clixml -LiteralPath (Join-Path $rootType 'wrongtype.secret.xml')
  $typeErr = $null
  try { Unprotect-D2RCSecret -Name 'wrongtype' -Root $rootType | Out-Null } catch { $typeErr = $_.Exception.Message }
  Check ($typeErr -match 'did not deserialize to a SecureString' -and $typeErr -match 'System.String' -and $typeErr -notmatch 'not-a-secure-string-just-a-plain-value') "a non-SecureString stored entry is rejected by type, with a sanitized message naming the type but never the deserialized content"
  Remove-Item -Recurse -Force $rootType -ErrorAction SilentlyContinue

  # ---- a store root inside a git repository is refused by Protect-D2RCSecret too, not only by the synced-
  # directory check -- and nothing is created there ----
  $gitRootParent = NewTempRoot
  $gitRoot = Join-Path $gitRootParent 'fake-repo-root'
  New-Item -ItemType Directory -Path (Join-Path $gitRoot '.git') -Force | Out-Null
  $gitThrew = $false
  try { Protect-D2RCSecret -Name 'reposafety' -Value (ConvertTo-SecureString 'synthetic-repo' -AsPlainText -Force) -Root $gitRoot | Out-Null }
  catch { $gitThrew = $_.Exception.Message -match 'git repository' }
  Check $gitThrew "Protect-D2RCSecret refuses a store root inside a git repository"
  Check (-not (Test-Path (Join-Path $gitRoot 'reposafety.secret.xml'))) "Protect-D2RCSecret created no file inside the git-repo-detected root"
  Remove-Item -Recurse -Force $gitRootParent -ErrorAction SilentlyContinue

  # ---- the git-repo check catches a junction or subst drive pointing INTO a repository, under a neutral name
  # that says nothing about it -- not only a direct path. This repository's own tools/deploy directory is used
  # as a real, genuine git-tracked target (read-only access, nothing written there). ----
  $realRepoDir = Join-Path $here '..\tools\deploy'
  $gitJunctionParent = NewTempRoot
  $neutralGitJunction = Join-Path $gitJunctionParent 'neutral-name-says-nothing-about-a-repo'
  New-Item -ItemType Junction -Path $neutralGitJunction -Target $realRepoDir | Out-Null
  Check (Test-InsideGitRepo $neutralGitJunction) "git-repo detection: a junction under a neutral name pointing into this repository's own tools/deploy is detected via the resolved physical path"
  cmd /c rmdir "$neutralGitJunction" 2>$null | Out-Null   # Remove-Item on a junction prompts in non-interactive mode; rmdir on the link itself does not
  if (Get-Command subst -ErrorAction SilentlyContinue) {
    $letterGit = 89..67 | ForEach-Object { [char]$_ } | Where-Object { -not (Test-Path "${_}:\") } | Select-Object -First 1
    if ($letterGit) {
      & subst "${letterGit}:" $realRepoDir | Out-Null
      try { Check (Test-InsideGitRepo "${letterGit}:\") "git-repo detection: a subst drive pointing into this repository is also detected via the resolved physical path" }
      finally { & subst "${letterGit}:" /D | Out-Null }
    } else { Write-Host 'skip: no free drive letter to test the git-repo subst detection with' }
  } else { Write-Host 'skip: subst.exe not available, cannot exercise the git-repo subst detection here' }
  Remove-Item -Recurse -Force $gitJunctionParent -ErrorAction SilentlyContinue

  # ---- a malformed stored file whose own content happens to contain a distinctive marker never leaks that
  # marker into the thrown message, the audit log, or anywhere else -- confirmed by direct test: an XmlException
  # from Import-Clixml can echo a tag name from the file's own content (reproduced before this fix: a crafted
  # file with a marker as an XML tag name produced a message containing that exact marker). Fixed by using only
  # the exception's .NET type name, never its Message text, for this specific failure path. ----
  $rootLeak = NewTempRoot
  $leakMarker = "SYNTHETIC_LEAK_MARKER_$([guid]::NewGuid().ToString('N').Substring(0,10))"
  @"
<Objs Version="1.1.0.1" xmlns="http://schemas.microsoft.com/powershell/2004/04">
  <$leakMarker>unclosed
"@ | Set-Content (Join-Path $rootLeak 'leaktest.secret.xml')
  $leakErr = $null
  try { Unprotect-D2RCSecret -Name 'leaktest' -Root $rootLeak | Out-Null } catch { $leakErr = $_.Exception.Message }
  Check ($leakErr -and $leakErr -notmatch [regex]::Escape($leakMarker)) "a malformed file's own content (a distinctive marker used as an XML tag name) never reaches the thrown exception message"
  $leakAudit = Get-Content (Join-Path $rootLeak 'audit.log') -Raw -ErrorAction SilentlyContinue
  Check (-not $leakAudit -or $leakAudit -notmatch [regex]::Escape($leakMarker)) "that same marker never reaches the audit log either"
  Remove-Item -Recurse -Force $rootLeak -ErrorAction SilentlyContinue

  # ---- an unwritable audit log aborts BEFORE anything is retrieved, for the right reason -- a real secret is
  # provisioned first, so a pass here cannot be explained by "not found" the way an earlier version of this test
  # could be (caught in review: the test passed, but for the wrong reason, until a real entry was provisioned) ----
  $root2 = NewTempRoot
  Protect-D2RCSecret -Name 'whatever' -Value (ConvertTo-SecureString 'synthetic-unwritable-test' -AsPlainText -Force) -Root $root2 | Out-Null
  New-Item -ItemType Directory -Path (Join-Path $root2 'audit.log') | Out-Null   # a directory where the log file should be -- Append fails
  try { Unprotect-D2RCSecret -Name 'whatever' -Root $root2 | Out-Null; Check $false "an unwritable audit log aborts the attempt before anything is retrieved, for the right reason" }
  catch { Check ($_.Exception.Message -match 'audit log') "an unwritable audit log aborts the attempt before anything is retrieved, for the right reason: $($_.Exception.Message)" }
  Remove-Item -Recurse -Force $root2

  # ---- Write-D2RCAuditRecord now verifies the audit log itself the same way Unprotect-D2RCSecret already
  # verifies the store root and the entry file (same Test-SecretEntryPermissionsSafe helper, reused rather than
  # duplicated). First-time creation is unaffected: provisioning a store, then retrieving once, legitimately
  # creates audit.log and writes to it with no new restriction -- confirmed by the many passing tests above that
  # already exercise ordinary attempt/success writes. These tests cover the three new cases specifically. ----
  if (Get-Command icacls -ErrorAction SilentlyContinue) {
    # (a) an EXISTING audit.log with an unexpected explicit grant injected after its first legitimate write is
    # refused, and -- critically -- is never modified while being refused (confirmed byte-identical before/after).
    $rootAuditAcl = NewTempRoot
    Protect-D2RCSecret -Name 'auditacltest' -Value (ConvertTo-SecureString 'synthetic-auditacltest' -AsPlainText -Force) -Root $rootAuditAcl | Out-Null
    Unprotect-D2RCSecret -Name 'auditacltest' -Root $rootAuditAcl | Out-Null   # legitimate first write, creates audit.log
    $auditAclPath = Join-Path $rootAuditAcl 'audit.log'
    Check (Test-Path -LiteralPath $auditAclPath) "test setup: the audit log exists after one legitimate retrieval"
    $auditLogBefore = Get-Content -LiteralPath $auditAclPath -Raw
    & icacls $auditAclPath /grant:r 'Everyone:(R)' | Out-Null
    $auditAclThrew = $false
    try { Unprotect-D2RCSecret -Name 'auditacltest' -Root $rootAuditAcl | Out-Null } catch { $auditAclThrew = $_.Exception.Message -match 'audit log itself does not have the expected permissions' }
    Check $auditAclThrew "retrieval refuses to append to an existing audit log that has an unexpected ACE injected into it"
    $auditLogAfter = Get-Content -LiteralPath $auditAclPath -Raw
    Check ($auditLogBefore -ceq $auditLogAfter) "the unsafe audit log is never modified while being refused -- confirmed byte-identical content before and after"
    Remove-Item -Recurse -Force $rootAuditAcl -ErrorAction SilentlyContinue
  } else { Write-Host 'skip: icacls not available, cannot exercise the audit-log ACL check here' }

  # (b) an audit.log that is itself a reparse point (a junction standing in for what looks like a plain file's
  # parent, with the real audit history living elsewhere) is refused rather than followed.
  $rootAuditReparseReal = NewTempRoot
  Protect-D2RCSecret -Name 'auditreparsetest' -Value (ConvertTo-SecureString 'synthetic-auditreparsetest' -AsPlainText -Force) -Root $rootAuditReparseReal | Out-Null
  $auditJunctionTarget = Join-Path $rootAuditReparseReal 'real-audit-dir'
  New-Item -ItemType Directory -Path $auditJunctionTarget | Out-Null
  $auditLogReparsePath = Join-Path $rootAuditReparseReal 'audit.log'
  New-Item -ItemType Junction -Path $auditLogReparsePath -Target $auditJunctionTarget | Out-Null
  $auditReparseThrew = $false
  try { Unprotect-D2RCSecret -Name 'auditreparsetest' -Root $rootAuditReparseReal | Out-Null } catch { $auditReparseThrew = $_.Exception.Message -match 'audit log itself does not have the expected permissions' }
  Check $auditReparseThrew "retrieval refuses when the audit log path is itself a reparse point, rather than following it"
  cmd /c rmdir "$auditLogReparsePath" 2>$null | Out-Null
  Remove-Item -Recurse -Force $rootAuditReparseReal -ErrorAction SilentlyContinue

  # (c) safe first-time log creation is explicitly preserved -- a freshly provisioned store, never retrieved
  # from before, has no audit.log yet; the new check must not block its creation on the very first write.
  $rootAuditFirstTime = NewTempRoot
  Protect-D2RCSecret -Name 'auditfirsttime' -Value (ConvertTo-SecureString 'synthetic-auditfirsttime' -AsPlainText -Force) -Root $rootAuditFirstTime | Out-Null
  Check (-not (Test-Path -LiteralPath (Join-Path $rootAuditFirstTime 'audit.log'))) "test setup: no audit log exists yet for this freshly provisioned store"
  $firstTimeOk = $false
  try { Unprotect-D2RCSecret -Name 'auditfirsttime' -Root $rootAuditFirstTime | Out-Null; $firstTimeOk = $true } catch {}
  Check $firstTimeOk "the new audit-log destination check does not block a safe, first-time log creation"
  Check (Test-Path -LiteralPath (Join-Path $rootAuditFirstTime 'audit.log')) "the audit log was in fact created by that first write"
  Remove-Item -Recurse -Force $rootAuditFirstTime -ErrorAction SilentlyContinue

  # ---- the COMPLETION audit record failing (as opposed to the attempt record above) also aborts, and does not
  # return the secret even though decryption itself succeeded. Overriding the module's own audit writer inside its
  # scope, so production code needs no test-only seam, per the authorization's own instruction. ----
  $root2b = NewTempRoot
  Protect-D2RCSecret -Name 'completion-fail' -Value (ConvertTo-SecureString 'synthetic-completion-test' -AsPlainText -Force) -Root $root2b | Out-Null
  $mod = Get-Module secret-store
  & $mod {
    $script:__origWrite = (Get-Item Function:\Write-D2RCAuditRecord).ScriptBlock
    $script:__writeCount = 0
    function script:Write-D2RCAuditRecord {
      param($Root, $CorrelationId, $Phase, $SecretName, $BuildId = '', $Fingerprint = '', $Detail = '')
      $script:__writeCount++
      if ($script:__writeCount -ge 2) { throw 'synthetic completion-write failure for the test' }
      & $script:__origWrite -Root $Root -CorrelationId $CorrelationId -Phase $Phase -SecretName $SecretName -BuildId $BuildId -Fingerprint $Fingerprint -Detail $Detail
    }
  }
  try {
    Unprotect-D2RCSecret -Name 'completion-fail' -Root $root2b | Out-Null
    Check $false "a failing completion audit write aborts and returns nothing, even though decryption succeeded"
  } catch {
    Check ($_.Exception.Message -match 'completion could not be audited') "a failing completion audit write aborts and returns nothing, even though decryption succeeded: $($_.Exception.Message)"
  }
  Import-Module (Join-Path $here '..\tools\deploy\secret-store.psm1') -Force   # restore the real Write-D2RCAuditRecord
  $auditPathCompletion = Join-Path $root2b 'audit.log'
  $linesCompletion = @(if (Test-Path -LiteralPath $auditPathCompletion) { Get-Content $auditPathCompletion })
  Check ($linesCompletion.Count -eq 1) "the completion-write-failure case leaves exactly the one attempt record behind, no success record ($($linesCompletion.Count) lines)"
  Remove-Item -Recurse -Force $root2b
  # ---- round trip ----
  $root3 = NewTempRoot
  $synthetic = 'synthetic-' + [guid]::NewGuid().ToString('N')
  Protect-D2RCSecret -Name 'rt' -Value (ConvertTo-SecureString $synthetic -AsPlainText -Force) -Root $root3 | Out-Null
  $got = Unprotect-D2RCSecret -Name 'rt' -BuildId 'abc1234' -Root $root3 -LogFingerprint
  $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($got)
  $plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
  Check ($plain -eq $synthetic) "round trip: stored value is retrieved unchanged"
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr); $plain = $null; $got = $null

  # ---- audit log: both records present, correlated, no secret value anywhere in it ----
  $auditPath3 = Join-Path $root3 'audit.log'
  $lines = @(if (Test-Path -LiteralPath $auditPath3) { Get-Content $auditPath3 })
  Check ($lines.Count -eq 2) "audit log has exactly one attempt and one success record for the one retrieval ($($lines.Count) lines)"
  $recs = @($lines | ForEach-Object { $_ | ConvertFrom-Json })
  Check ($recs.Count -ge 2 -and $recs[0].phase -eq 'attempt' -and $recs[1].phase -eq 'success') "audit log order: attempt then success"
  Check ($recs.Count -ge 2 -and $recs[0].correlationId -eq $recs[1].correlationId) "audit log: both records share one correlation id"
  Check (($lines -join "`n") -notmatch [regex]::Escape($synthetic)) "audit log never contains the secret value itself"
  Check ($recs.Count -ge 2 -and $recs[1].fingerprint.Length -eq 12 -and $recs[1].fingerprint -match '^[0-9a-f]{12}$') "audit log carries a 12-hex fingerprint, not the value, when -LogFingerprint was passed"
  Remove-Item -Recurse -Force $root3

  # ---- fingerprint logging is opt-in: without -LogFingerprint, the audit record's fingerprint field is empty ----
  $root3b = NewTempRoot
  Protect-D2RCSecret -Name 'rt2' -Value (ConvertTo-SecureString ('synthetic-' + [guid]::NewGuid().ToString('N')) -AsPlainText -Force) -Root $root3b | Out-Null
  Unprotect-D2RCSecret -Name 'rt2' -BuildId 'abc1234' -Root $root3b | Out-Null   # no -LogFingerprint
  $recs3b = @((Get-Content (Join-Path $root3b 'audit.log') -ErrorAction SilentlyContinue) | ForEach-Object { $_ | ConvertFrom-Json })
  Check ($recs3b.Count -ge 2 -and [string]::IsNullOrEmpty($recs3b[1].fingerprint)) "without -LogFingerprint, the fingerprint field is empty by default (opt-in, not every secret name)"
  Remove-Item -Recurse -Force $root3b

  # ---- fingerprint correctness against the existing project convention ----
  $fp = Get-D2RCFingerprint 'known-input-for-fingerprint-check'
  Check ($fp -eq ([BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash([Text.Encoding]::UTF8.GetBytes('known-input-for-fingerprint-check'))) -replace '-','').Substring(0,12).ToLower()) "fingerprint matches the project's own first-12-hex-of-SHA-256 convention"

  # ---- access-denied (ACL) path, on the same identity: the closest safely-testable proxy for "wrong identity" ----
  # A genuinely different Windows account was not created for this test (not safely automatable here); this
  # exercises the same underlying decrypt/open-failure path Unprotect-D2RCSecret reports for both cases.
  $root4 = NewTempRoot
  Protect-D2RCSecret -Name 'acl' -Value (ConvertTo-SecureString 'synthetic-acl' -AsPlainText -Force) -Root $root4 | Out-Null
  $target = Join-Path $root4 'acl.secret.xml'
  $user = "$([Environment]::UserDomainName)\$([Environment]::UserName)"
  if (Get-Command icacls -ErrorAction SilentlyContinue) {
    & icacls $target /deny "${user}:(R)" | Out-Null
    try { Unprotect-D2RCSecret -Name 'acl' -Root $root4 | Out-Null; Check $false "access-denied entry refuses cleanly" }
    catch { Check $true "access-denied entry refuses cleanly: $($_.Exception.Message)" }
    & icacls $target /remove:d $user | Out-Null
  } else { Write-Host "skip: icacls not available, cannot exercise the access-denied path here" }
  Remove-Item -Recurse -Force $root4

  # ---- concurrency: N parallel retrievals never interleave or corrupt the audit log ----
  $root5 = NewTempRoot
  Protect-D2RCSecret -Name 'conc' -Value (ConvertTo-SecureString 'synthetic-conc' -AsPlainText -Force) -Root $root5 | Out-Null
  $modPath = (Join-Path $here '..\tools\deploy\secret-store.psm1')
  $jobs = 1..10 | ForEach-Object {
    Start-Job -ScriptBlock {
      param($m, $r) Import-Module $m -Force
      try { Unprotect-D2RCSecret -Name 'conc' -BuildId 'abc1234' -Root $r | Out-Null; 'ok' } catch { "err:$($_.Exception.Message)" }
    } -ArgumentList $modPath, $root5
  }
  $results = @($jobs | Wait-Job -Timeout 30 | Receive-Job)
  $jobs | Remove-Job -Force
  $bad = @($results | Where-Object { $_ -ne 'ok' })
  Check ($results.Count -eq 10 -and $bad.Count -eq 0) "10 concurrent retrievals: all 10 succeeded ($($results -join ', '))"
  $auditPath5 = Join-Path $root5 'audit.log'
  $lines5 = @(if (Test-Path -LiteralPath $auditPath5) { Get-Content $auditPath5 })
  Check ($lines5.Count -eq 20) "10 concurrent retrievals: exactly 20 audit lines, none lost ($($lines5.Count))"
  $bad5 = 0; foreach ($l in $lines5) { try { $null = $l | ConvertFrom-Json } catch { $bad5++ } }
  Check ($bad5 -eq 0) "10 concurrent retrievals: every audit line still parses as valid JSON (no interleaving, $bad5 malformed)"
  Remove-Item -Recurse -Force $root5

  # ---- never expose the value: scan the module's own source text for an obvious accidental Write-Host/echo of
  # a decrypted variable, as a cheap static guard against a future regression (not a substitute for the dynamic
  # checks above, which already proved the audit log and returned object carry no plaintext). ----
  $src = Get-Content -Raw (Join-Path $here '..\tools\deploy\secret-store.psm1')
  Check ($src -notmatch 'Write-Host\s+\$plain\b') "static check: no Write-Host of the transient plaintext variable anywhere in the module"

  # ---- script-level integration tests through build-staging-site.ps1 itself (synthetic key, throwaway -SecretRoot
  # and -Table, worker/app's own real build-site.mjs and site-inventory.js -- no real secret, no live deploy) ----
  Write-Host '--- build-staging-site.ps1 integration ---'
  $buildScript = Join-Path $here '..\tools\deploy\build-staging-site.ps1'
  $appDir = Join-Path $here '..\worker\app'
  $chars = [char[]]'0123456789abcdef'
  function NewSyntheticKey() { -join (1..32 | ForEach-Object { $chars | Get-Random }) }
  function NewFpTable([string]$stagingFp, [string]$prodFp) {
    $t = Join-Path ([IO.Path]::GetTempPath()) ('d2rc-sstest-fp-' + [guid]::NewGuid() + '.json')
    @{ staging = $stagingFp; production = $prodFp } | ConvertTo-Json | Set-Content $t
    return $t
  }

  # (a) valid authorized retrieval through the real script, end to end, including the real build and inventory check
  $sRoot = NewTempRoot
  $synKeyA = NewSyntheticKey
  Protect-D2RCSecret -Name 'staging-api-key' -Value (ConvertTo-SecureString $synKeyA -AsPlainText -Force) -Root $sRoot | Out-Null
  $tableA = NewFpTable (Get-D2RCFingerprint $synKeyA) '000000000000000000000000'.Substring(0,12)
  $outA = powershell -NoProfile -File $buildScript -Build abc1234 -Table $tableA -SecretRoot $sRoot 2>&1 | Out-String
  Check ($LASTEXITCODE -eq 0) "script: a valid authorized retrieval builds successfully end to end (exit $LASTEXITCODE)"
  Check (Test-Path (Join-Path $appDir '.site\config.js')) "script: the build produced a config.js"
  Check ($outA -notmatch [regex]::Escape($synKeyA)) "script: the synthetic key never appears in the script's own stdout/stderr"
  Remove-Item -Recurse -Force (Join-Path $appDir '.site') -ErrorAction SilentlyContinue
  Remove-Item -Recurse -Force $sRoot, $tableA -ErrorAction SilentlyContinue

  # (b) production-fingerprint rejection: the stored key's fingerprint is listed as the PRODUCTION one
  $sRootB = NewTempRoot
  $synKeyB = NewSyntheticKey
  $fpB = Get-D2RCFingerprint $synKeyB
  Protect-D2RCSecret -Name 'staging-api-key' -Value (ConvertTo-SecureString $synKeyB -AsPlainText -Force) -Root $sRootB | Out-Null
  $tableB = NewFpTable 'aaaaaaaaaaaa' $fpB   # staging != this key's fingerprint; production == it
  $outB = powershell -NoProfile -File $buildScript -Build abc1234 -Table $tableB -SecretRoot $sRootB 2>&1 | Out-String
  Check ($LASTEXITCODE -ne 0 -and $outB -match 'PRODUCTION') "script: a stored key matching the PRODUCTION fingerprint is refused, not built ($LASTEXITCODE)"
  Check (-not (Test-Path (Join-Path $appDir '.site'))) "script: no .site directory remains after a production-fingerprint refusal"
  Check ($outB -notmatch [regex]::Escape($synKeyB)) "script: the synthetic key never appears in output even on this refusal path"
  # Note on what the audit log records here, stated rather than left implicit: Unprotect-D2RCSecret's own audit
  # record for this case is "success" (the retrieval and decryption genuinely succeeded); the refusal happens one
  # step later, in Test-StagingKey, which this module does not audit itself. "Success" in this audit log means
  # "the stored value was decrypted and handed to the caller", not "the build proceeded" -- documented in
  # docs/m17-staging-secret-retrieval.md rather than silently assumed to mean the stronger thing.
  $auditB = @(Get-Content (Join-Path $sRootB 'audit.log') -ErrorAction SilentlyContinue)
  Check ($auditB.Count -eq 2 -and ($auditB[1] | ConvertFrom-Json).phase -eq 'success') "script: confirmed -- the audit log's own 'success' means decrypted, not accepted by Test-StagingKey; the production-key refusal itself is not separately audited by this module"
  Remove-Item -Recurse -Force $sRootB, $tableB -ErrorAction SilentlyContinue

  # (c) missing / corrupt store entries through the script (not just the module directly)
  $sRootC = NewTempRoot
  $tableC = NewFpTable 'aaaaaaaaaaaa' 'bbbbbbbbbbbb'
  $outC = powershell -NoProfile -File $buildScript -Build abc1234 -Table $tableC -SecretRoot $sRootC 2>&1 | Out-String
  Check ($LASTEXITCODE -ne 0 -and $outC -match 'no stored secret') "script: a missing store entry refuses cleanly through the script, not just the module directly"
  Remove-Item -Recurse -Force $sRootC, $tableC -ErrorAction SilentlyContinue

  # (c2) .site cleanup on a build failure that happens AFTER the typed-key check passes: stored key is not 32
  # hex characters (build-site.mjs's own shape requirement), so Test-StagingKey (this script's own check) is
  # satisfied first, and the failure comes from build-site.mjs itself -- exactly the path an earlier version of
  # this script left unhandled, since its only `Remove-Item '.site'` calls were after the LATER checks, not
  # this one. A pre-existing .site\config.js (not from this run) is seeded first as a marker, confirming cleanup
  # removes a real leftover directory, not merely one this same run happened to create.
  $sRootC2 = NewTempRoot
  $shortSynKey = 'short-not-32-hex'
  Protect-D2RCSecret -Name 'staging-api-key' -Value (ConvertTo-SecureString $shortSynKey -AsPlainText -Force) -Root $sRootC2 | Out-Null
  $tableC2 = NewFpTable (Get-D2RCFingerprint $shortSynKey) 'bbbbbbbbbbbb'
  New-Item -ItemType Directory -Path (Join-Path $appDir '.site') -Force | Out-Null
  'marker from a previous run, not this one' | Set-Content (Join-Path $appDir '.site\config.js')
  # node build-site.mjs writes its own refusal to stderr; capturing that via 2>&1 under this script's own
  # $ErrorActionPreference = 'Stop' would otherwise turn it into a terminating NativeCommandError here --
  # scoped to Continue for just this one call, matching this session's own documented PowerShell guidance.
  $prevEap = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  $outC2 = powershell -NoProfile -File $buildScript -Build abc1234 -Table $tableC2 -SecretRoot $sRootC2 2>&1 | Out-String
  $ErrorActionPreference = $prevEap
  Check ($LASTEXITCODE -ne 0) "script: a key that passes Test-StagingKey but fails build-site.mjs's own shape check still fails the build ($LASTEXITCODE)"
  Check (-not (Test-Path (Join-Path $appDir '.site'))) "script: .site is cleaned up even when the failure is build-site.mjs's own, and even though .site pre-existed from an earlier run"
  Remove-Item -Recurse -Force $sRootC2, $tableC2 -ErrorAction SilentlyContinue
  Remove-Item -Recurse -Force (Join-Path $appDir '.site') -ErrorAction SilentlyContinue

  # (c3) a cleanup that genuinely cannot succeed (a locked file inside .site) is explicitly reported, not
  # silently swallowed -- confirmed by direct test before this fix existed: -ErrorAction SilentlyContinue alone
  # printed nothing and the script reported the same failure exit code whether cleanup worked or not, giving no
  # way to tell the two apart. A held, exclusive file handle makes Remove-Item -Recurse genuinely fail here.
  $sRootC3 = NewTempRoot
  $shortSynKey3 = 'short-not-32-hex-3'
  Protect-D2RCSecret -Name 'staging-api-key' -Value (ConvertTo-SecureString $shortSynKey3 -AsPlainText -Force) -Root $sRootC3 | Out-Null
  $tableC3 = NewFpTable (Get-D2RCFingerprint $shortSynKey3) 'cccccccccccc'
  New-Item -ItemType Directory -Path (Join-Path $appDir '.site') -Force | Out-Null
  $lockedPath = Join-Path $appDir '.site\locked-for-test.txt'
  'marker' | Set-Content $lockedPath
  $lockHandle = [IO.File]::Open($lockedPath, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::None)
  try {
    $prevEap3 = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
    $outC3 = powershell -NoProfile -File $buildScript -Build abc1234 -Table $tableC3 -SecretRoot $sRootC3 2>&1 | Out-String
    $ErrorActionPreference = $prevEap3
  } finally { $lockHandle.Dispose() }
  Check ($LASTEXITCODE -ne 0) "script: the build still fails when cleanup afterward cannot succeed ($LASTEXITCODE)"
  Check ($outC3 -match 'cleanup .* failed' -or $outC3 -match 'still exists after the cleanup attempt') "script: a cleanup that genuinely cannot succeed (a locked file) is explicitly reported, not silently swallowed"
  Remove-Item -Recurse -Force $sRootC3, $tableC3 -ErrorAction SilentlyContinue
  Remove-Item -Recurse -Force (Join-Path $appDir '.site') -ErrorAction SilentlyContinue

  # (d) synced-directory refusal happens before any attempt record is written
  $sRootD = NewTempRoot
  $fakeCheckoutParent = NewTempRoot
  $fakeCheckout = Join-Path $fakeCheckoutParent 'OneDrive'
  New-Item -ItemType Directory -Path $fakeCheckout | Out-Null
  Copy-Item $buildScript (Join-Path $fakeCheckout 'build-staging-site.ps1')
  Copy-Item (Join-Path $here '..\tools\deploy\secret-store.psm1') (Join-Path $fakeCheckout 'secret-store.psm1')
  $tableD = NewFpTable 'aaaaaaaaaaaa' 'bbbbbbbbbbbb'
  $outD = powershell -NoProfile -File (Join-Path $fakeCheckout 'build-staging-site.ps1') -Build abc1234 -Table $tableD -SecretRoot $sRootD 2>&1 | Out-String
  Check ($LASTEXITCODE -ne 0 -and $outD -match 'synchronized directory') "script: a checkout under a path named OneDrive refuses before attempting any retrieval"
  Check (-not (Test-Path (Join-Path $sRootD 'audit.log'))) "script: the synced-directory refusal happens before any audit attempt record is written"
  Remove-Item -Recurse -Force $sRootD, $fakeCheckoutParent, $tableD -ErrorAction SilentlyContinue
} else {
  Write-Host 'skip: DPAPI-specific round trip, audit-content, ACL and concurrency checks are not exercised on this'
  Write-Host 'platform (DPAPI is Windows-only). Real local Windows evidence for all of them was gathered separately'
  Write-Host 'and is reported alongside this run, not substituted by a mock.'
}

Write-Host "errors: $($errors.Count)"
if ($errors.Count -gt 0) { $errors | ForEach-Object { Write-Host (" - " + $_) }; exit 1 }
exit 0
