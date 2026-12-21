<#
Builds the STAGING site only with the staging Bungie application's public API key. Fails closed on a missing, wrong or
unknown key, before and after the build, and on the release inventory / build-stamp check afterward (05M, owner review:
icons/assets references, required config.js, and the Worker-only files build-site.mjs always writes -- _headers and
every file in cloud/).

05M M17: the key is retrieved from the DPAPI-protected store (secret-store.psm1, provisioned once via
secret-store-admin.ps1 -Name staging-api-key) with an auditable, append-only retrieval log. It is never printed or
stored by this script; the fingerprint check and in-memory scrubbing below are unchanged from before M17. This
script also refuses to run at all from inside a synchronized directory (OneDrive or similar), since the built
.site\config.js would otherwise sync a plaintext key to the cloud.

  .\tools\deploy\build-staging-site.ps1 -Build <build id> [-LocalDefsOff]

-LocalDefsOff builds with the local plug copy turned off (05K).

-CheckOnly runs only the key check (tests give the key in D2RC_BUILD_KEY and their own -Table).
-SecretRoot points the DPAPI store at a throwaway directory instead of the real one (tests only; mirrors -Table).
Works in Windows PowerShell 5.1 and PowerShell 7.
#>
param([string]$Build = '', [switch]$CheckOnly, [string]$Table = '', [switch]$LocalDefsOff, [string]$SecretRoot = '')
$ErrorActionPreference = 'Stop'
if (-not $Table) { $Table = Join-Path $PSScriptRoot 'key-fingerprints.json' }
$ids = Get-Content -Raw -LiteralPath $Table | ConvertFrom-Json
if ($ids.staging -notmatch '^[0-9a-f]{12}$' -or $ids.production -notmatch '^[0-9a-f]{12}$' -or $ids.staging -eq $ids.production) { Write-Host 'key check: the fingerprint table is incomplete'; exit 1 }
function Get-Mark([string]$s) { $b = [Text.Encoding]::UTF8.GetBytes($s); ([BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash($b)) -replace '-', '').Substring(0, 12).ToLower() }
function Test-StagingKey([string]$key, [string]$what) {
  if (-not $key) { Write-Host "key check: no API key ($what)"; return $false }
  $m = Get-Mark $key
  if ($m -eq $ids.staging) { Write-Host "key check: $what matches staging"; return $true }
  if ($m -eq $ids.production) { Write-Host "key check: STOP, $what is the PRODUCTION key"; return $false }
  Write-Host "key check: STOP, $what is an unknown key"; return $false
}

if ($CheckOnly) { if (Test-StagingKey ([string]$env:D2RC_BUILD_KEY) 'the key') { exit 0 } else { exit 1 } }
if (-not $Build) { Write-Host 'Give -Build <build id>.'; exit 2 }

Import-Module (Join-Path $PSScriptRoot 'secret-store.psm1') -Force
if (Test-SyncedDirectoryPath $PSScriptRoot) { Write-Host 'key check: STOP, this checkout is inside a synchronized directory (OneDrive or similar); the generated config.js would sync a plaintext key to the cloud. Build from a non-synchronized path.'; exit 1 }

$app = Join-Path $PSScriptRoot '..\..\worker\app'
# 05M M17 (second review round): the OUTPUT path needs the same check as the checkout itself -- .site does not
# need to exist yet for this to work, since Test-SyncedDirectoryPath resolves the nearest existing ancestor
# ($app itself, which does exist) rather than only the literal .site path.
if (Test-SyncedDirectoryPath (Join-Path $app '.site')) { Write-Host 'key check: STOP, the build output directory is inside a synchronized directory (OneDrive or similar); the generated config.js would sync a plaintext key to the cloud.'; exit 1 }
try { $sec = Unprotect-D2RCSecret -Name 'staging-api-key' -BuildId $Build -LogFingerprint -Root:$SecretRoot }
catch { Write-Host ('key check: STOP, ' + $_.Exception.Message); exit 1 }
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)
$buildSucceeded = $false
try {
  $k = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
  if (-not (Test-StagingKey $k 'the typed key')) { exit 1 }
  Push-Location $app
  try {
    $extra = if ($LocalDefsOff) { @('--local-defs', 'off') } else { @() }
    # 05M M17: the key goes to build-site.mjs over stdin, never as a command-line argument -- an argument is
    # visible to any other process on this machine via a process listing (ps, Get-Process CommandLine); stdin is not.
    # Issue #164: --staging is the one trusted signal for the persistent STAGING header (shell.js reads
    # config.js's own staging: true) -- only this script ever passes it; build-production-site.ps1 has no
    # such parameter at all, so production can never carry it, by construction, not by a runtime check.
    $k | node build-site.mjs --api-key-stdin --build $Build --staging @extra
    if ($LASTEXITCODE -ne 0) { Write-Host 'STOP: build failed'; exit 1 }
    $builtKey = [regex]::Match((Get-Content -Raw -LiteralPath '.site\config.js'), 'apiKey: "([^"]*)"').Groups[1].Value
    if (-not (Test-StagingKey $builtKey 'the built config.js')) { exit 1 }
    node (Join-Path $PSScriptRoot 'site-inventory.js') '.site' $Build '--worker'
    if ($LASTEXITCODE -ne 0) { Write-Host 'STOP: release inventory check failed'; exit 1 }
    $buildSucceeded = $true
  } finally {
    # 05M M17 (second review round): a graceful failure anywhere above (build failed, wrong key in config.js,
    # release inventory check failed) must not leave a plaintext config.js behind -- moved to one place, in
    # `finally`, rather than a separate `Remove-Item` before each individual `exit`, so no future failure path
    # can be added without this running. Cannot run after a forced kill (taskkill /F, a crash, power loss) --
    # no PowerShell `finally` can, on any failure path, in this or any other script in this codebase.
    if (-not $buildSucceeded -and (Test-Path -LiteralPath '.site')) {
      try { Remove-Item -Recurse -Force '.site' -ErrorAction Stop }
      catch { Write-Host "WARNING: cleanup of the failed build's .site directory itself failed -- a plaintext config.js may still be on disk at $((Resolve-Path '.site' -ErrorAction SilentlyContinue).Path): $($_.Exception.Message)" }
      if (Test-Path -LiteralPath '.site') { Write-Host "WARNING: .site still exists after the cleanup attempt -- check it by hand before the next build." }
    }
    Pop-Location
  }
} finally {
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
  if ($sec) { $sec.Dispose() }
  Remove-Variable k, sec, bstr, builtKey -ErrorAction SilentlyContinue
}
