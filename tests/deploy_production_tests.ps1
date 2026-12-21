<#
Tests for tools/deploy/deploy-production.ps1 against a FAKE wrangler (tests/fake_wrangler.js) inside a
throwaway fixture repository (tests/deploy_production_fixture.js, itself built on
tests/deploy_staging_fixture.js). No real wrangler runs, nothing reaches Cloudflare, no credential is
read, and the real repository is never deployed from. Focused on what is NEW for production -- the shared
deploy-guard.js logic (integrity, digest, read-back) is already covered by deploy_staging_tests.ps1 and is
unchanged here. Works in Windows PowerShell 5.1 and PowerShell 7 (the CI runner uses pwsh on Linux).
#>
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$fixtureJs = Join-Path $here 'deploy_production_fixture.js'
$psExe = (Get-Process -Id $PID).Path
$errors = @()
function Check([bool]$cond, [string]$msg, [string]$detail = '') {
  if ($cond) { Write-Host "ok   $msg" } else { Write-Host "FAIL $msg"; if ($detail) { Write-Host ('     ' + ($detail -replace "`r?`n", "`n     ")) }; $script:errors += $msg }
}
$made = New-Object System.Collections.ArrayList
function New-Fixture([hashtable]$opts = @{}) {
  $parent = Join-Path ([IO.Path]::GetTempPath()) ('d2rc-prodwrap-' + [guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $parent -Force | Out-Null
  $null = $made.Add($parent)
  $optsFile = Join-Path ([IO.Path]::GetTempPath()) ('d2rc-prodwrap-opts-' + [guid]::NewGuid().ToString('N') + '.json')
  $null = $made.Add($optsFile)
  [IO.File]::WriteAllText($optsFile, ($opts | ConvertTo-Json -Compress), (New-Object System.Text.UTF8Encoding($false)))
  $lines = & node -e "const f=require(process.argv[1]); const o=JSON.parse(require('fs').readFileSync(process.argv[3],'utf8')); console.log(JSON.stringify(f.build(process.argv[2], o)));" $fixtureJs $parent $optsFile
  $j = ($lines | Select-Object -Last 1) | ConvertFrom-Json
  if (-not $j -or -not $j.root) { throw ('fixture build failed: ' + ($lines -join "`n")) }
  $state = Join-Path ([IO.Path]::GetTempPath()) ('d2rc-prodwrap-state-' + [guid]::NewGuid().ToString('N'))
  $null = $made.Add($state)
  [pscustomobject]@{ Root = $j.root; Build = $j.build; State = $state; Script = (Join-Path $j.root 'tools/deploy/deploy-production.ps1') }
}
function Run([object]$fx, [string[]]$ScriptArgs, [string]$mode = '', [hashtable]$extraEnv = @{}) {
  $env:FAKE_WR_STATE = $fx.State; $env:FAKE_WR_MODE = $mode
  foreach ($k in $extraEnv.Keys) { Set-Item -LiteralPath ('Env:' + $k) -Value $extraEnv[$k] }
  $ErrorActionPreference = 'Continue'
  try {
    $out = & $psExe -NoProfile -NonInteractive -File $fx.Script @ScriptArgs 2>&1 | Out-String
    $code = $LASTEXITCODE
  } finally {
    $env:FAKE_WR_MODE = ''; $env:FAKE_WR_STATE = ''
    foreach ($k in $extraEnv.Keys) { Remove-Item -LiteralPath ('Env:' + $k) -ErrorAction SilentlyContinue }
  }
  [pscustomobject]@{ Code = $code; Out = $out }
}
function Calls([object]$fx) {
  $f = Join-Path $fx.State 'log.jsonl'
  if (-not (Test-Path -LiteralPath $f)) { return @() }
  @(Get-Content -LiteralPath $f | Where-Object { $_ } | ForEach-Object { $_ | ConvertFrom-Json })
}
function RealDeploys([object]$fx) { @(Calls $fx | Where-Object { $_.args[0] -eq 'deploy' -and ($_.args -notcontains '--dry-run') }).Count }

# ---------- static facts, the new script specifically ----------
$src = Get-Content -Raw -LiteralPath (Join-Path $here '../tools/deploy/deploy-production.ps1')
Check ($src -notmatch '\bnpx\b|\bnpm\s+(i|install|ci|exec)\b') 'the wrapper never downloads or installs anything (no npx, no npm install)'
Check ($src -notmatch 'wrangler(\.cmd)?\s+(login|whoami)|CLOUDFLARE_|CF_API') 'no Cloudflare credential or login is touched by the wrapper'
Check ($src -match "' rollback --env production'" -and $src -notmatch "Invoke-Bounded[^\n]*'rollback'") '-Rollback only ever PRINTS the rollback command, never runs it'
Check ($src -match 'DPAPI|secret-store' -and $src -notmatch 'Unprotect-D2RCSecret') 'no DPAPI staging-key lookup -- a gatewayReads build carries no key to retrieve'

# ---------- 1. verification only is the default and deploys nothing; first-deployment note shown ----------
$fx = New-Fixture; $b = $fx.Build
$r = Run $fx @('-Build', $b)
Check ($r.Code -eq 0 -and $r.Out -match 'VERIFIED ONLY\. NOTHING WAS DEPLOYED') '1. default mode: verifies and deploys nothing' $r.Out
Check ((RealDeploys $fx) -eq 0) '1. no real deploy call was made'
Check ($r.Out -match 'FIRST production deployment') '1. the first-deployment note is shown when nothing has been deployed yet' $r.Out

# ---------- 2. WRITES_ENABLED preflight refuses before anything is built or deployed ----------
$fx2 = New-Fixture @{ writesEnabled = 'true' }
$r = Run $fx2 @('-Build', $fx2.Build)
Check ($r.Code -eq 10 -and $r.Out -match 'WRITES_ENABLED preflight' -and $r.Out -match 'PRE-DEPLOYMENT FAILURE') '2. WRITES_ENABLED = "true" is refused, pre-deployment, before any dry run' $r.Out
Check ((RealDeploys $fx2) -eq 0) '2. no real deploy call was made'

# ---------- 3. a leaked key in config.js is refused by the key-free build check (negative control: the
# clean fixture from test 1 already proved this check does not fire on a genuinely key-free build) ----------
$fx3 = New-Fixture @{ includeKey = $true }
$r = Run $fx3 @('-Build', $fx3.Build)
Check ($r.Code -eq 10 -and $r.Out -match 'key-free build check' -and $r.Out -match 'PRE-DEPLOYMENT FAILURE') '3. a leaked apiKey field in config.js is caught before any dry run' $r.Out
Check ((RealDeploys $fx3) -eq 0) '3. no real deploy call was made'

# ---------- 4. -Rollback refuses outright when no previous version exists ----------
$fx4 = New-Fixture
$r = Run $fx4 @('-Rollback')
Check ($r.Code -eq 10 -and $r.Out -match 'ROLLBACK REFUSED' -and $r.Out -match 'nothing to roll back TO') '4. -Rollback refuses when no deployment exists yet, instead of inventing a target' $r.Out
Check ($r.Out -notmatch "'wrangler.*rollback") '4. no rollback command is printed when there is nothing to roll back to' $r.Out

# ---------- 5. a real deploy succeeds, is verified, and prints the secret-provisioning guidance ----------
$fx5 = New-Fixture; $b5 = $fx5.Build
$r = Run $fx5 @('-Build', $b5, '-Deploy', '-AuthorizeDeploy', $b5, '-ServedBuild', $b5)
Check ($r.Code -eq 0 -and $r.Out -match 'RESULT: DEPLOYED AND VERIFIED\.') '5. a real deploy succeeds and is verified' $r.Out
Check ((RealDeploys $fx5) -eq 1) '5. exactly one real deploy call was made'
Check ($r.Out -match 'wrangler secret put' -and $r.Out -match 'docs/production-setup\.md section 9\.2') '5. the secret-provisioning sequence is printed after a real deploy' $r.Out
Check ($r.Out -match 'does not rebuild or accept different code') '5. the "secret put redeploys the same code" warning is printed' $r.Out

# ---------- 6. -Rollback now prints the exact command (never runs it) once a previous deployment exists ----------
$r = Run $fx5 @('-Rollback')
Check ($r.Code -eq 0 -and $r.Out -match 'current deployment: version') '6. -Rollback identifies the current deployment once one exists' $r.Out
Check ($r.Out -match 'wrangler\.js rollback --env production') '6. -Rollback prints the exact command for the owner to run themselves' $r.Out
Check ((Calls $fx5 | Where-Object { $_.args -contains 'rollback' }).Count -eq 0) '6. -Rollback never actually calls wrangler rollback'

# ---------- 7. -ReadBackOnly after the deploy confirms the same build id ----------
$r = Run $fx5 @('-Build', $b5, '-ReadBackOnly', '-ServedBuild', $b5)
Check ($r.Code -eq 0 -and $r.Out -match 'RESULT: READ BACK AND VERIFIED\.') '7. -ReadBackOnly confirms the deployed build after the fact' $r.Out

foreach ($p in $made) { Remove-Item -Recurse -Force -LiteralPath $p -ErrorAction SilentlyContinue }
Write-Host "`n$(@($errors).Count) failed"
if (@($errors).Count -gt 0) { exit 1 }
