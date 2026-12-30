<#
Builds the PRODUCTION site. Unlike staging, this build carries no Bungie API key in the browser at all: it
always passes build-site.mjs's --gateway-reads option and never accepts an --api-key -- every Bungie read
the production frontend makes goes through the Worker's own server-held credential instead
(worker/app/src/public.js, cloud/cloudmode.js). --api-key is refused outright by this script, as a second,
independent gate on top of build-site.mjs's own refusal, so a typo or a copied staging command can never
pass a key through.

Fails closed, mirroring build-staging-site.ps1's own discipline:
  - refuses from inside a synchronized directory (OneDrive or similar), checkout and output both
  - refuses if [env.production.vars].WRITES_ENABLED in wrangler.toml is anything but the literal string
    "false", unless it is "true" and -AuthorizeWrites names this very build (in-game writes on; the
    deployment then also needs an authorization that allows writes). Missing, repeated or mistyped is
    refused (a preflight on top of tests/ci_guard_tests.js's own check -- cheap, and this script is the
    last thing to run before any production asset exists)
  - runs site-inventory.js's checkNoBrowserKey against the built output -- a hard gate: config.js must have
    no apiKey field and must say gatewayReads: true, and no 32-character hexadecimal value may appear
    anywhere in the build
  - runs the existing site-inventory.js checkInventory/checkBuildStamp/checkAssetReferences (--worker) too
  - on ANY finding, removes .site and exits 1 -- never leaves a partial or unverified build on disk

This script only builds and verifies. It never deploys anything and never touches a Cloudflare credential.
Deploying is tools/deploy/deploy-production.ps1's own, separate, still-not-implemented step -- see
docs/production-setup.md section 7. There is nothing in this script to provision or retrieve: no key exists
for this build, so there is no secret-store.psm1 lookup here (staging's own DPAPI retrieval has nothing to
do for a build that never carries a key).

  .\tools\deploy\build-production-site.ps1 -Build <build id> [-LocalDefsOff]

-LocalDefsOff builds with the local plug copy turned off (05K), same meaning as staging's own flag.
-WranglerToml overrides the config file checked for WRITES_ENABLED (tests only; mirrors -Table elsewhere).
Works in Windows PowerShell 5.1 and PowerShell 7.
#>
param([string]$Build = '', [switch]$LocalDefsOff, [string]$WranglerToml = '', [switch]$ApiKey, [string]$AuthorizeWrites = '')
$ErrorActionPreference = 'Stop'

# A second, independent refusal on top of build-site.mjs's own --gateway-reads/--api-key conflict check:
# this script's own parameter set has no way to accept a key at all, but -ApiKey exists only so a caller who
# tries anyway gets a plain, named reason instead of PowerShell's own "unrecognized parameter" error -- never
# wired to anything that could pass a value through.
if ($ApiKey) { Write-Host 'STOP: this script never accepts an API key -- a production build ships none, by design (--gateway-reads only).'; exit 1 }
if (-not $Build) { Write-Host 'Give -Build <build id>.'; exit 2 }

$app = Join-Path $PSScriptRoot '..\..\worker\app'
Import-Module (Join-Path $PSScriptRoot 'secret-store.psm1') -Force
if (Test-SyncedDirectoryPath $PSScriptRoot) { Write-Host 'STOP: this checkout is inside a synchronized directory (OneDrive or similar). Build from a non-synchronized path.'; exit 1 }
if (Test-SyncedDirectoryPath (Join-Path $app '.site')) { Write-Host 'STOP: the build output directory is inside a synchronized directory (OneDrive or similar).'; exit 1 }

if (-not $WranglerToml) { $WranglerToml = Join-Path $app 'wrangler.toml' }
# What wrangler itself would deploy (deploy-guard.js writes): the file's text alone can be read in more than one way
$root = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$ErrorActionPreference = 'Continue'
$out = & node (Join-Path $PSScriptRoot 'deploy-guard.js') 'writes' '--root' $root '--config' (Resolve-Path -LiteralPath $WranglerToml).Path 2>&1 | Out-String
$code = $LASTEXITCODE
$ErrorActionPreference = 'Stop'
$writes = if ($code -eq 0 -and $out -match '"writes":"(on|off)"') { $Matches[1] } else { '' }
if (-not $writes) { Write-Host ('STOP: ' + $out.Trim() + '. Refusing to build a production asset while this is not confirmed.'); exit 1 }
if ($writes -ceq 'on') {
  # building deploys nothing; the deployment itself also needs an authorization file that allows writes (deploy-production.ps1)
  if ($AuthorizeWrites -cne $Build) { Write-Host 'STOP: [env.production.vars].WRITES_ENABLED is "true". A build for a release with in-game writes on needs -AuthorizeWrites with the same build id as -Build.'; exit 1 }
} elseif ($AuthorizeWrites) { Write-Host 'STOP: -AuthorizeWrites was given, but [env.production.vars].WRITES_ENABLED is "false". There is nothing to authorize: leave it out.'; exit 1 }

Push-Location $app
$buildSucceeded = $false
try {
  $extra = if ($LocalDefsOff) { @('--local-defs', 'off') } else { @() }
  node build-site.mjs --gateway-reads --build $Build @extra
  if ($LASTEXITCODE -ne 0) { Write-Host 'STOP: build failed'; exit 1 }
  node (Join-Path $PSScriptRoot 'site-inventory.js') '.site' $Build '--worker'
  if ($LASTEXITCODE -ne 0) { Write-Host 'STOP: release inventory check failed'; exit 1 }
  node -e "const { checkNoBrowserKey } = require('$(((Join-Path $PSScriptRoot 'site-inventory.js') -replace '\\','/'))'); const f = checkNoBrowserKey('.site'); if (f.length) { console.log('key-free build check: ' + f.length + ' finding(s)'); for (const x of f) console.log('  ' + x); process.exit(1); } console.log('key-free build check: clean');"
  if ($LASTEXITCODE -ne 0) { Write-Host 'STOP: this build is not genuinely key-free -- see the findings above'; exit 1 }
  $buildSucceeded = $true
} finally {
  if (-not $buildSucceeded -and (Test-Path -LiteralPath '.site')) {
    try { Remove-Item -Recurse -Force '.site' -ErrorAction Stop }
    catch { Write-Host "WARNING: cleanup of the failed build's .site directory itself failed: $($_.Exception.Message)" }
  }
  Pop-Location
}
Write-Host ('production build ok: ' + $Build + ' (gatewayReads, no key, inventory and key-free checks both clean)')
