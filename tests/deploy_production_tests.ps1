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

# ---------- 1b. the EXACT real Cloudflare answer for a Workers script that has never been deployed
# (confirmed against a real account during preflight, Dec 21 2026: a 404-shaped error, code 10007, "This
# Worker does not exist on your account" -- not a successful empty list) is recognized as a KNOWN first
# deployment, not folded into the generic "could not be read -- unknown" bucket ----------
$fx1b = New-Fixture; $b1b = $fx1b.Build
$r = Run $fx1b @('-Build', $b1b) 'rb-neverdeployed'
Check ($r.Out -match 'FIRST production deployment' -and $r.Out -notmatch 'treated as unknown') '1b. the real "Worker does not exist, code 10007" answer is read as a KNOWN first deployment, not Unknown' $r.Out

# ---------- 1c. negative control: a DIFFERENT Cloudflare error code, worded similarly to 1b, must NOT be
# read as evidence of a first deployment -- only the exact 10007 signal may ever be. Any other failure
# (permission, connectivity, an unrelated error code) stays Unknown and still blocks the real deploy from
# treating itself as the first one ----------
$fx1c = New-Fixture; $b1c = $fx1c.Build
$r = Run $fx1c @('-Build', $b1c) 'rb-othercode'
Check ($r.Out -match 'treated as unknown' -and $r.Out -notmatch 'FIRST production deployment') '1c. a different Cloudflare error code is NOT read as a known first deployment -- stays Unknown' $r.Out
# same negative control against the pre-existing generic failure mode, for completeness
$fx1d = New-Fixture; $b1d = $fx1d.Build
$r = Run $fx1d @('-Build', $b1d) 'rb-fail'
Check ($r.Out -match 'treated as unknown' -and $r.Out -notmatch 'FIRST production deployment') '1d. a generic "not logged in" failure is NOT read as a known first deployment -- stays Unknown' $r.Out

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
Check ($r.Code -eq 10 -and $r.Out -match 'ROLLBACK REFUSED' -and $r.Out -match 'only 0 deployment') '4. -Rollback refuses when no deployment exists yet, instead of inventing a target' $r.Out
Check ($r.Out -notmatch "'wrangler.*rollback") '4. no rollback command is printed when there is nothing to roll back to' $r.Out

# ---------- 5. the FIRST deploy succeeds, is wrangler-verified and Access-protected, but defers served-
# build confirmation (correction 1: no admin-console deadlock) and names the next step as the owner's own
# explicit authorization, not an automatic continuation ----------
$fx5 = New-Fixture; $b5 = $fx5.Build
$r = Run $fx5 @('-Build', $b5, '-Deploy', '-AuthorizeDeploy', $b5, '-ServedBuild', $b5)
Check ($r.Code -eq 0 -and $r.Out -match 'RESULT: DEPLOYED, WRANGLER-VERIFIED, ACCESS-PROTECTED\. SERVED-BUILD CONFIRMATION DEFERRED\.') '5. the first deploy succeeds, verified and Access-protected, served-build deferred' $r.Out
Check ($r.Out -match 'FIRST production deployment' -and $r.Out -match 'admin console is not reachable yet') '5. the deferral explains why (admin console not reachable before secrets exist)' $r.Out
Check ((RealDeploys $fx5) -eq 1) '5. exactly one real deploy call was made'
Check ($r.Out -match 'wrangler secret put' -and $r.Out -match 'docs/production-setup\.md section 9\.2') '5. the secret-provisioning sequence is printed after a real deploy' $r.Out
Check ($r.Out -match 'under your own explicit authorization') '5. secret entry is explicitly named as the owner''s own authorization, not automatic' $r.Out
Check ($r.Out -match 'does not rebuild or accept different') '5. the "secret put redeploys the same code" warning is printed' $r.Out
Check ($r.Out -match 'Access protection confirmed') '5. Access protection was actually checked (not skipped) before the deferred result' $r.Out
# note that -ServedBuild was passed above and had no effect: it must never be consulted on the deferred path
Check ($r.Out -notmatch 'served build id confirmed by you') '5. served-build confirmation text never appears on a deferred (first-deployment) result' $r.Out

# ---------- 5b. -ReadBackOnly -ServedBuild, run AFTER secrets would have been entered, completes served-
# build confirmation for the SAME build -- the step deferred above is still reachable, just not automatic ----
$r = Run $fx5 @('-Build', $b5, '-ReadBackOnly', '-ServedBuild', $b5)
Check ($r.Code -eq 0 -and $r.Out -match 'RESULT: READ BACK AND VERIFIED\.') '5b. -ReadBackOnly -ServedBuild completes the deferred confirmation afterward' $r.Out

# ---------- 5c (correction 2, negative control before the fix): -Rollback refuses with only ONE
# deployment on record -- one deployment is the CURRENT state, not a fallback to restore ----
$r = Run $fx5 @('-Rollback')
Check ($r.Code -eq 10 -and $r.Out -match 'ROLLBACK REFUSED' -and $r.Out -match 'only 1 deployment') '5c. -Rollback refuses with exactly one deployment -- nothing distinct exists to restore' $r.Out
Check ($r.Out -notmatch "'wrangler.*rollback") '5c. no rollback command is printed with only one deployment' $r.Out

# ---------- 6. a SECOND deploy (secrets now presumed entered, per the documented sequence) makes the
# served-build check run inline again, as before, and -Rollback can now identify a genuine prior version ----
$r = Run $fx5 @('-Build', $b5, '-Deploy', '-AuthorizeDeploy', $b5, '-ServedBuild', $b5)
Check ($r.Code -eq 0 -and $r.Out -match 'RESULT: DEPLOYED AND VERIFIED\.') '6. a second deploy (secrets already in place) completes served-build confirmation inline' $r.Out
Check ((RealDeploys $fx5) -eq 2) '6. exactly two real deploy calls exist on this fixture now'
$r = Run $fx5 @('-Rollback')
Check ($r.Code -eq 10 -and $r.Out -match 'ROLLBACK REFUSED' -and $r.Out -match 'no -RollbackTarget was named') '6b. -Rollback with a distinct previous deployment existing STILL refuses without a named target -- a count alone never qualifies one' $r.Out
Check ($r.Out -match 'current deployment: version' -and $r.Out -match 'Candidates on record' -and $r.Out -match ('tag: ' + $b5)) '6b. the refusal lists the real candidates (version id + tag) for the owner to judge themselves' $r.Out
Check ($r.Out -notmatch "'wrangler.*rollback --env production'") '6b. no rollback command is printed when no target was named' $r.Out
Check ((Calls $fx5 | Where-Object { $_.args -contains 'rollback' }).Count -eq 0) '6b. -Rollback never actually calls wrangler rollback'

# ---------- 6c. -RollbackTarget naming a tag that was never deployed anywhere is refused, not guessed at ----------
$r = Run $fx5 @('-Rollback', '-RollbackTarget', 'nonexistent-build-tag-zzz')
Check ($r.Code -eq 10 -and $r.Out -match 'ROLLBACK REFUSED' -and $r.Out -match 'no deployment carries build tag "nonexistent-build-tag-zzz"') '6c. -RollbackTarget naming an unknown tag is refused, never invented' $r.Out
Check ($r.Out -notmatch "'wrangler.*rollback --env production'") '6c. no rollback command is printed for an unidentifiable target' $r.Out

# ---------- 6d. -RollbackTarget naming the EARLIER deployment's own real tag (both deploys in this
# fixture happen to share build id $b5 -- the first deployment's version still carries it, distinct from
# the current, SECOND deployment's version, which is excluded as "current") succeeds and identifies it ----------
$r = Run $fx5 @('-Rollback', '-RollbackTarget', $b5)
Check ($r.Code -eq 0 -and $r.Out -match 'current deployment: version' -and $r.Out -match ('identified rollback target: version .* build tag "' + $b5 + '"')) '6d. an owner-named, explicitly identified target is accepted and distinguished from the current deployment' $r.Out
Check ($r.Out -match 'wrangler\.js rollback --env production') '6d. -Rollback prints the exact command once a target is explicitly identified' $r.Out
Check ($r.Out -match 'named by you, not inferred by this script') '6d. the script is explicit that naming the target is the owner''s own claim, not its own inference' $r.Out
Check ((Calls $fx5 | Where-Object { $_.args -contains 'rollback' }).Count -eq 0) '6d. -Rollback still never actually calls wrangler rollback'

# ---------- 7. correction 1's other half: Access protection failing is its own, more severe outcome (22),
# never folded into "the deploy still succeeded" just because WRITES_ENABLED is "false" ----
$fx7 = New-Fixture; $b7 = $fx7.Build
$r = Run $fx7 @('-Build', $b7, '-Deploy', '-AuthorizeDeploy', $b7) -extraEnv @{ FAKE_ACCESS_MODE = 'fail' }
Check ($r.Code -eq 22 -and $r.Out -match 'ACCESS PROTECTION NOT CONFIRMED' -and $r.Out -match 'DISABLE EXPOSURE NOW') '7. an Access-protection failure is reported as its own severe outcome (exit 22), not folded into success' $r.Out
Check ($r.Out -match 'WRITES_ENABLED being "false" does not make an unprotected Worker safe') '7. the message explicitly refuses to treat WRITES_ENABLED=false as sufficient on its own' $r.Out
Check ($r.Out -notmatch 'wrangler secret put') '7. no secret-provisioning guidance is printed when Access protection failed' $r.Out
Check ((RealDeploys $fx7) -eq 1) '7. the deploy itself still happened (the code is live, only unverified for Access) -- the test asserts the SCRIPT reports this honestly, not that nothing was uploaded'
# negative control: the SAME fixture with the default (passing) fake access check succeeds normally,
# proving the exit-22 path above is specific to the failure mode, not some other unrelated difference
$fx7b = New-Fixture; $b7b = $fx7b.Build
$r = Run $fx7b @('-Build', $b7b, '-Deploy', '-AuthorizeDeploy', $b7b)
Check ($r.Code -eq 0 -and $r.Out -notmatch 'ACCESS PROTECTION NOT CONFIRMED') '7. negative control: the same scenario with Access protection passing does not hit the exit-22 path' $r.Out

foreach ($p in $made) { Remove-Item -Recurse -Force -LiteralPath $p -ErrorAction SilentlyContinue }
Write-Host "`n$(@($errors).Count) failed"
if (@($errors).Count -gt 0) { exit 1 }
