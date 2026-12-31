<#
Tests for tools/deploy/build-production-site.ps1. Runs the real script against this repository's own
worker/app (needs npm ci there) with a disposable output directory per scenario -- no Cloudflare credential,
no wrangler call (this script never makes one), nothing deployed. Works in Windows PowerShell 5.1 and
PowerShell 7 (the CI runner uses pwsh on Linux).
#>
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$repo = Join-Path $here '..'
$script = Join-Path $repo 'tools/deploy/build-production-site.ps1'
$psExe = (Get-Process -Id $PID).Path
$errors = @()
function Check([bool]$cond, [string]$msg, [string]$detail = '') {
  if ($cond) { Write-Host "ok   $msg" } else { Write-Host "FAIL $msg"; if ($detail) { Write-Host ('     ' + ($detail -replace "`r?`n", "`n     ")) }; $script:errors += $msg }
}
$made = New-Object System.Collections.ArrayList
function New-Out() {
  $p = Join-Path ([IO.Path]::GetTempPath()) ('d2rc-prodbuild-' + [guid]::NewGuid().ToString('N'))
  $null = $made.Add($p)
  return $p
}
function Run([string[]]$ScriptArgs) {
  $ErrorActionPreference = 'Continue'
  $out = & $psExe -NoProfile -NonInteractive -File $script @ScriptArgs 2>&1 | Out-String
  [pscustomobject]@{ Code = $LASTEXITCODE; Out = $out }
}
function Write-Toml([string]$writesEnabled) {
  $p = Join-Path ([IO.Path]::GetTempPath()) ('d2rc-prodbuild-toml-' + [guid]::NewGuid().ToString('N') + '.toml')
  $null = $made.Add($p)
  @"
[env.production]
name = "d2rc-app-production"
[env.production.vars]
WRITES_ENABLED = "$writesEnabled"
[env.production.triggers]
crons = []
[env.staging]
[env.staging.vars]
WRITES_ENABLED = "false"
"@ | Set-Content -LiteralPath $p
  return $p
}

# ---------- static facts about the script ----------
$src = Get-Content -Raw -LiteralPath $script
Check ($src -notmatch '\bnpx\b|\bnpm\s+(i|install|ci|exec)\b') 'the script never downloads or installs anything (no npx, no npm install)'
Check ($src -notmatch 'wrangler(\.cmd)?\s+(login|whoami|deploy)|CLOUDFLARE_|CF_API') 'no Cloudflare credential, login or deploy is touched by this script -- build only'
Check ($src -match '--gateway-reads' -and $src -notmatch '--api-key\b.*\$') 'the build call always passes --gateway-reads and never forwards an api key'

# ---------- 1. a real build succeeds and leaves a clean, key-free .site ----------
Push-Location (Join-Path $repo 'worker/app')
try {
  $env:D2RC_PROD_OUT = $null
  Remove-Item -Recurse -Force '.site' -ErrorAction SilentlyContinue
  $r = Run @('-Build', 'abc12345')
  Check ($r.Code -eq 1 -and $r.Out -match 'needs -AuthorizeWrites') '1. the repository''s own configuration (writes on) is not built without -AuthorizeWrites' $r.Out
  $r = Run @('-Build', 'abc12345', '-AuthorizeWrites', 'abc12345')
  Check ($r.Code -eq 0 -and $r.Out -match 'production build ok: abc12345') '1. a real build succeeds' $r.Out
  $cfg = Get-Content -Raw -LiteralPath '.site/config.js'
  Check ($cfg -notmatch 'apiKey\s*:' -and $cfg -match 'gatewayReads:\s*true') '1. config.js has no apiKey field and says gatewayReads: true' $cfg
  Check (-not ([regex]::Match($cfg, '[0-9a-fA-F]{32}').Success)) '1. config.js has no key-shaped value'
  Remove-Item -Recurse -Force '.site' -ErrorAction SilentlyContinue
} finally { Pop-Location }

# ---------- 2. -ApiKey is refused outright, a second independent gate ----------
$r = Run @('-Build', 'abc12345', '-ApiKey')
Check ($r.Code -eq 1 -and $r.Out -match 'never accepts an API key') '2. -ApiKey is refused with a plain reason' $r.Out

# ---------- 3. no -Build is refused ----------
$r = Run @()
Check ($r.Code -eq 2 -and $r.Out -match 'Give -Build') '3. a missing -Build is refused' $r.Out

# ---------- 4. WRITES_ENABLED preflight ----------
$badToml = Write-Toml 'true'
$r = Run @('-Build', 'abc12345', '-WranglerToml', $badToml)
Check ($r.Code -eq 1 -and $r.Out -match 'needs -AuthorizeWrites') '4. WRITES_ENABLED = "true" without -AuthorizeWrites is refused before any build is attempted' $r.Out
$r = Run @('-Build', 'abc12345', '-WranglerToml', $badToml, '-AuthorizeWrites', 'abc12346')
Check ($r.Code -eq 1 -and $r.Out -match 'needs -AuthorizeWrites') '4. -AuthorizeWrites for another build is refused' $r.Out
foreach ($v in @('True', 'TRUE', 'False', 'yes', '1', '')) {
  $r = Run @('-Build', 'abc12345', '-WranglerToml', (Write-Toml $v), '-AuthorizeWrites', 'abc12345')
  Check ($r.Code -eq 1 -and $r.Out -match 'not the literal string') ('4. a mistyped value is refused, even with -AuthorizeWrites: "' + $v + '"') $r.Out
}
$r = Run @('-Build', 'abc12345', '-WranglerToml', (Write-Toml 'false'), '-AuthorizeWrites', 'abc12345')
Check ($r.Code -eq 1 -and $r.Out -match 'nothing to authorize') '4. -AuthorizeWrites with writes off is refused' $r.Out
Push-Location (Join-Path $repo 'worker/app')
try { Check (-not (Test-Path '.site')) '4. no .site directory was even created for the refused build' } finally { Pop-Location }

$okToml = Write-Toml 'false'
Push-Location (Join-Path $repo 'worker/app')
try {
  Remove-Item -Recurse -Force '.site' -ErrorAction SilentlyContinue
  $r = Run @('-Build', 'abc12345', '-WranglerToml', $okToml)
  Check ($r.Code -eq 0) '4. WRITES_ENABLED = "false" allows the build to proceed' $r.Out
  Remove-Item -Recurse -Force '.site' -ErrorAction SilentlyContinue
  $r = Run @('-Build', 'abc12345', '-WranglerToml', (Write-Toml 'true'), '-AuthorizeWrites', 'abc12345')
  Check ($r.Code -eq 0) '4. WRITES_ENABLED = "true" with -AuthorizeWrites for this build builds (building deploys nothing)' $r.Out
  Remove-Item -Recurse -Force '.site' -ErrorAction SilentlyContinue
} finally { Pop-Location }

# ---------- 5. negative control: section(name)-style scoping, not a bare string search ----------
# a wrangler.toml where [env.staging] is WRITES_ENABLED = "false" but [env.production] is "true" must still
# be refused -- proves the check reads the production SECTION specifically, not just "somewhere in the file"
$mixedToml = Join-Path ([IO.Path]::GetTempPath()) ('d2rc-prodbuild-mixed-' + [guid]::NewGuid().ToString('N') + '.toml')
$made.Add($mixedToml) | Out-Null
@"
[env.staging]
[env.staging.vars]
WRITES_ENABLED = "false"
[env.production]
[env.production.vars]
WRITES_ENABLED = "true"
"@ | Set-Content -LiteralPath $mixedToml
$r = Run @('-Build', 'abc12345', '-WranglerToml', $mixedToml)
Check ($r.Code -eq 1 -and $r.Out -match 'needs -AuthorizeWrites') '5. negative control: a true production value is caught even with a false staging value elsewhere in the same file' $r.Out

foreach ($p in $made) { Remove-Item -Recurse -Force -LiteralPath $p -ErrorAction SilentlyContinue }
Write-Host "`n$(@($errors).Count) failed"
if (@($errors).Count -gt 0) { exit 1 }
