<#
Builds the STAGING site only with the staging Bungie application's public API key. Fails closed on a missing, wrong or
unknown key, before and after the build, and on the release inventory / build-stamp check afterward (05M, owner review:
icons/assets references, required config.js, and the Worker-only files build-site.mjs always writes -- _headers and
every file in cloud/). The key is typed at a hidden prompt; it is never printed or stored.

  .\tools\deploy\build-staging-site.ps1 -Build <build id> [-LocalDefsOff]

-LocalDefsOff builds with the local plug copy turned off (05K).

-CheckOnly runs only the key check (tests give the key in D2RC_BUILD_KEY and their own -Table).
Works in Windows PowerShell 5.1 and PowerShell 7.
#>
param([string]$Build = '', [switch]$CheckOnly, [string]$Table = '', [switch]$LocalDefsOff)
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

$app = Join-Path $PSScriptRoot '..\..\worker\app'
$sec = Read-Host 'Staging app API key (hidden)' -AsSecureString
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)
try {
  $k = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
  if (-not (Test-StagingKey $k 'the typed key')) { exit 1 }
  Push-Location $app
  try {
    $extra = if ($LocalDefsOff) { @('--local-defs', 'off') } else { @() }
    node build-site.mjs --api-key $k --build $Build @extra
    if ($LASTEXITCODE -ne 0) { Write-Host 'STOP: build failed'; exit 1 }
    $built = [regex]::Match((Get-Content -Raw -LiteralPath '.site\config.js'), 'apiKey: "([^"]*)"').Groups[1].Value
    if (-not (Test-StagingKey $built 'the built config.js')) { Remove-Item -Recurse -Force '.site'; exit 1 }
    node (Join-Path $PSScriptRoot 'site-inventory.js') '.site' $Build '--worker'
    if ($LASTEXITCODE -ne 0) { Write-Host 'STOP: release inventory check failed'; Remove-Item -Recurse -Force '.site'; exit 1 }
  } finally { Pop-Location }
} finally {
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
  Remove-Variable k, sec, bstr, built -ErrorAction SilentlyContinue
}
