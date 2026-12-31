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
# the owner's one-time authorization for this fixture, as the owner's own process would write it. $over changes single fields
function Authorize([object]$fx, [string]$over = '{}') {
  $f = [IO.Path]::GetTempFileName(); [IO.File]::WriteAllText($f, $over)
  $id = & node -e "const f=require(process.argv[1]); console.log(f.authorize(process.argv[2],'production',process.argv[3],JSON.parse(require('fs').readFileSync(process.argv[4],'utf8'))))" (Join-Path $here 'deploy_staging_fixture.js') $fx.Root $fx.State $f
  Remove-Item -LiteralPath $f; return ([string]$id).Trim()
}
$env:CLAUDE_CODE_SESSION_ID = 'test-session-a'   # the runner the test authorizations are for
function Run([object]$fx, [string[]]$ScriptArgs, [string]$mode = '', [hashtable]$extraEnv = @{}) {
  if ($ScriptArgs -contains '-Deploy' -and $ScriptArgs -contains '-AuthorizeDeploy' -and $ScriptArgs -notcontains '-Authorization') { $ScriptArgs += @('-Authorization', (Authorize $fx)) }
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
function AccessCalls([object]$fx) {
  $f = Join-Path $fx.State 'access.jsonl'
  if (-not (Test-Path -LiteralPath $f)) { return @() }
  @(Get-Content -LiteralPath $f | Where-Object { $_ } | ForEach-Object { $_ | ConvertFrom-Json })
}
# a history the fake wrangler answers with: newest last, like Cloudflare
function Set-History([object]$fx, [object[]]$versions) {
  New-Item -ItemType Directory -Path $fx.State -Force | Out-Null
  $file = Join-Path $fx.State 'history-in.json'
  [IO.File]::WriteAllText($file, (ConvertTo-Json -InputObject @($versions) -Depth 6), (New-Object System.Text.UTF8Encoding($false)))
  & node -e @'
const fs=require('fs'),p=require('path'),dir=process.argv[1],h=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));
const at=i=>new Date(Date.now()-(h.length-i)*3600e3).toISOString(),T=(name,text)=>({type:'plain_text',name,text});
fs.writeFileSync(p.join(dir,'versions.json'),JSON.stringify(h.map((v,i)=>({id:v.id,annotations:Object.assign({'workers/triggered_by':v.tag?'version_upload':'secret'},v.tag?{'workers/tag':v.tag}:{}),metadata:{created_on:at(i)},
  resources:{bindings:[T('ENVIRONMENT','production'),T('WRITES_ENABLED',v.writes||'false'),T('APP_ORIGIN','https://fx-production.example.workers.dev'),{type:'d1',name:'DB',id:'db-production'},{type:'assets',name:'ASSETS'},...(v.secrets||[]).map(name=>({type:'secret_text',name}))]}}))));
fs.writeFileSync(p.join(dir,'deployments.json'),JSON.stringify(h.map((v,i)=>({id:'d'+i,annotations:{'workers/triggered_by':'deployment'},versions:[{version_id:v.id,percentage:v.pct||100}],created_on:at(i)}))));
'@ $fx.State $file
}
function RealDeploys([object]$fx) { @(Calls $fx | Where-Object { $_.args[0] -eq 'deploy' -and ($_.args -notcontains '--dry-run') }).Count }

# ---------- static facts, the new script specifically ----------
$src = Get-Content -Raw -LiteralPath (Join-Path $here '../tools/deploy/deploy-production.ps1')
Check ($src -notmatch '\bnpx\b|\bnpm\s+(i|install|ci|exec)\b') 'the wrapper never downloads or installs anything (no npx, no npm install)'
Check ($src -notmatch 'wrangler(\.cmd)?\s+(login|whoami)|CLOUDFLARE_|CF_API') 'no Cloudflare credential or login is touched by the wrapper'
Check ($src -match "rollback ' \+ \`$cand\.VersionId \+ ' --env production'" -and $src -notmatch "Invoke-Bounded[^\n]*'rollback'") '-Rollback only ever PRINTS the rollback command, with the exact version id, and never runs it'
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
Check ($r.Code -eq 0 -and $r.Out -match 'RESULT: DEPLOYED, WRANGLER-VERIFIED, ADMIN PROTECTED\. SERVED-BUILD CONFIRMATION DEFERRED\.') '5. the first deploy succeeds, verified, admin protected, served-build deferred' $r.Out
Check ($r.Out -match 'FIRST production deployment' -and $r.Out -match 'admin console is not reachable yet') '5. the deferral explains why (admin console not reachable before secrets exist)' $r.Out
Check ((RealDeploys $fx5) -eq 1) '5. exactly one real deploy call was made'
Check ($r.Out -match 'wrangler secret put' -and $r.Out -match 'docs/production-setup\.md section 9\.2') '5. the secret-provisioning sequence is printed after a real deploy' $r.Out
Check ($r.Out -match 'under your own explicit authorization') '5. secret entry is explicitly named as the owner''s own authorization, not automatic' $r.Out
Check ($r.Out -match 'does not rebuild or accept different') '5. the "secret put redeploys the same code" warning is printed' $r.Out
Check ($r.Out -match 'admin protection confirmed' -and @(AccessCalls $fx5)[-1].args -contains '--admin-only') '5. the admin protection was really checked; the site, which has no secrets yet, was not' $r.Out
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

# ---------- 5d. the same build again: it is live already, so nothing is sent, whatever is authorized ----------
$r = Run $fx5 @('-Build', $b5, '-Deploy', '-AuthorizeDeploy', $b5, '-ServedBuild', $b5)
Check ($r.Code -eq 10 -and $r.Out -match 'ALREADY LIVE' -and (RealDeploys $fx5) -eq 1) '5d. a build that is live already is not deployed again' $r.Out
# from here on the first version counts as an older build
$vf = Join-Path $fx5.State 'versions.json'; [IO.File]::WriteAllText($vf, ([IO.File]::ReadAllText($vf)).Replace(('"workers/tag":"' + $b5 + '"'), '"workers/tag":"aaaaaaaa"'))

# ---------- 6. a SECOND deploy (secrets now presumed entered, per the documented sequence) makes the
# served-build check run inline again, as before, and -Rollback can now identify a genuine prior version ----
$r = Run $fx5 @('-Build', $b5, '-Deploy', '-AuthorizeDeploy', $b5, '-ServedBuild', $b5)
Check ($r.Code -eq 0 -and $r.Out -match 'RESULT: DEPLOYED AND VERIFIED\.') '6. a second deploy (secrets already in place) completes served-build confirmation inline' $r.Out
Check ((RealDeploys $fx5) -eq 2) '6. exactly two real deploy calls exist on this fixture now'
Check ($r.Out -match 'live now, and the way back: version [0-9a-f-]{36}' -and $r.Out -match 'The version it replaced, for a rollback: [0-9a-f-]{36}') '6. the version being replaced is read before the upload and named again at the end' $r.Out
Check ($r.Out -notmatch 'enter the Cloudflare secrets now' -and $r.Out -match 'do not enter them again') '6. a later deploy never asks for the secrets again' $r.Out
$ac = @(AccessCalls $fx5)[-1].args
Check ($ac -contains '--build' -and $ac -contains $b5 -and $ac -notcontains '--admin-only' -and $r.Out -match 'public site confirmed') '6. the public site must serve exactly this build' ($ac -join ' ')
Check ($r.Out -match 'in-game writes off \(read back from Cloudflare\)' -and $r.Out -match 'second factor cannot be seen from outside') '6. writes off is read from the live version, and the second factor is honestly left to the owner' $r.Out
$r = Run $fx5 @('-Rollback')
Check ($r.Code -eq 10 -and $r.Out -match 'ROLLBACK REFUSED' -and $r.Out -match 'no -RollbackTarget was named') '6b. -Rollback with a distinct previous deployment existing STILL refuses without a named target -- a count alone never qualifies one' $r.Out
Check ($r.Out -match 'current deployment: version' -and $r.Out -match 'Candidates on record' -and $r.Out -match 'tag: aaaaaaaa') '6b. the refusal lists the real candidates (version id + tag) for the owner to judge themselves' $r.Out
Check ($r.Out -notmatch "'wrangler.*rollback --env production'") '6b. no rollback command is printed when no target was named' $r.Out
Check ((Calls $fx5 | Where-Object { $_.args -contains 'rollback' }).Count -eq 0) '6b. -Rollback never actually calls wrangler rollback'

# ---------- 6c. -RollbackTarget naming a tag that was never deployed anywhere is refused, not guessed at ----------
$r = Run $fx5 @('-Rollback', '-RollbackTarget', 'nonexistent-build-tag-zzz')
Check ($r.Code -eq 10 -and $r.Out -match 'ROLLBACK REFUSED' -and $r.Out -match 'no deployment carries build tag "nonexistent-build-tag-zzz"') '6c. -RollbackTarget naming an unknown tag is refused, never invented' $r.Out
Check ($r.Out -notmatch "'wrangler.*rollback --env production'") '6c. no rollback command is printed for an unidentifiable target' $r.Out

# ---------- 6d. -RollbackTarget naming the EARLIER deployment's own real tag succeeds and identifies it ----------
$r = Run $fx5 @('-Rollback', '-RollbackTarget', 'aaaaaaaa')
Check ($r.Code -eq 0 -and $r.Out -match 'current deployment: version' -and $r.Out -match ('identified rollback target: version .* build tag "aaaaaaaa"')) '6d. an owner-named, explicitly identified target is accepted and distinguished from the current deployment' $r.Out
Check ($r.Out -match 'wrangler\.js" rollback [0-9a-f-]{36} --env production') '6d. -Rollback prints the exact command, with the version id, once a target is explicitly identified' $r.Out
Check ($r.Out -match 'named by you, not inferred by this script') '6d. the script is explicit that naming the target is the owner''s own claim, not its own inference' $r.Out
Check ((Calls $fx5 | Where-Object { $_.args -contains 'rollback' }).Count -eq 0) '6d. -Rollback still never actually calls wrangler rollback'

# ---------- 7. what the exposure check found decides the outcome ----------
$cases = @(
  @{ mode = 'admin'; code = 22; text = 'ADMIN PROTECTION NOT CONFIRMED'; what = 'admin protection not confirmed is its own severe outcome (exit 22)' },
  @{ mode = 'crash'; code = 22; text = 'ADMIN PROTECTION NOT CONFIRMED'; what = 'a check that broke is not a pass: not confirmed (exit 22)' },
  @{ mode = 'site'; code = 20; text = 'PUBLIC SITE DOES NOT WORK AS INTENDED'; what = 'a site that fails players is exit 20' },
  @{ mode = 'bungie'; code = 20; text = 'BUNGIE IS IN MAINTENANCE'; what = 'Bungie in maintenance is named as such, and is still not a confirmed release' })
foreach ($c in $cases) {
  $fx7 = New-Fixture; $b7 = $fx7.Build
  Set-History $fx7 @(@{ id = '11111111-1111-4111-8111-111111111111'; tag = 'aaaaaaaa' })
  $r = Run $fx7 @('-Build', $b7, '-Deploy', '-AuthorizeDeploy', $b7, '-ServedBuild', $b7) -extraEnv @{ FAKE_ACCESS_MODE = $c.mode }
  Check ($r.Code -eq $c.code -and $r.Out -match $c.text -and $r.Out -match 'THE DEPLOYMENT HAPPENED' -and $r.Out -notmatch 'RESULT:') ('7. ' + $c.what) $r.Out
  Check ((RealDeploys $fx7) -eq 1) '7. the upload is reported as having happened, once'
  if ($c.mode -eq 'admin') { Check ($r.Out -match 'does not make an unprotected admin console safe' -and $r.Out -match 'DISABLE EXPOSURE NOW') '7. writes being off is never taken as enough' $r.Out }
  if ($c.mode -eq 'bungie') { Check ($r.Out -match 'rollback would not help' -and $r.Out -notmatch '-RollbackVersion [0-9a-f]') '7. maintenance never suggests a rollback' $r.Out }
  if ($c.mode -eq 'site') { Check ($r.Out -match '-RollbackVersion 11111111-1111-4111-8111-111111111111') '7. a failing site names the exact version to go back to' $r.Out }
}
$fx7c = New-Fixture; $b7c = $fx7c.Build
Set-History $fx7c @(@{ id = '11111111-1111-4111-8111-111111111111'; tag = 'aaaaaaaa' })
$r = Run $fx7c @('-Build', $b7c, '-Deploy', '-AuthorizeDeploy', $b7c, '-ServedBuild', $b7c) 'live-writes-on'
Check ($r.Code -eq 22 -and $r.Out -match 'IN-GAME WRITES OFF NOT CONFIRMED' -and $r.Out -notmatch 'RESULT:') '7. a deployed version with writes on is exit 22, whatever wrangler.toml says' $r.Out

# ---------- 11. a release with in-game writes on: the configuration, -AuthorizeWrites and the one-time authorization must all say so ----------
function WritesRun([string]$config, [string]$auth, [string[]]$more, [string]$mode = '') {
  $x = if ($config -eq 'false') { New-Fixture } else { New-Fixture @{ writesEnabled = $config } }
  Set-History $x @(@{ id = '11111111-1111-4111-8111-111111111111'; tag = 'aaaaaaaa' })
  $b = $x.Build
  $a = @('-Build', $b, '-Deploy', '-AuthorizeDeploy', $b, '-ServedBuild', $b, '-Authorization', (Authorize $x $auth)) + @($more | ForEach-Object { $_ -replace '^BUILD$', $b })
  $r = Run $x $a $mode
  [pscustomobject]@{ Code = $r.Code; Out = $r.Out; Deploys = (RealDeploys $x); Fx = $x }
}
$on = '{"writes":"on"}'
$r = WritesRun 'true' $on @('-AuthorizeWrites', 'BUILD') 'live-writes-on'
Check ($r.Code -eq 0 -and $r.Deploys -eq 1 -and $r.Out -match 'in-game writes on \(read back from Cloudflare\)') '11. authorized in all three places: deployed once, and read back as on' $r.Out
$refused = @(
  @{ c = 'true';  a = $on; m = @(); t = 'needs -AuthorizeWrites'; what = 'the authorization alone is not enough: -AuthorizeWrites is missing' },
  @{ c = 'true';  a = $on; m = @('-AuthorizeWrites', 'deadbeef'); t = 'needs -AuthorizeWrites'; what = '-AuthorizeWrites names another build' },
  @{ c = 'true';  a = '{}'; m = @('-AuthorizeWrites', 'BUILD'); t = 'does not allow in-game writes'; what = 'the parameter alone is not enough: the authorization says nothing' },
  @{ c = 'true';  a = '{"writes":"On"}'; m = @('-AuthorizeWrites', 'BUILD'); t = 'not understood'; what = 'a mistyped field in the authorization' },
  @{ c = 'true';  a = '{"writes":true}'; m = @('-AuthorizeWrites', 'BUILD'); t = 'not understood'; what = 'a field of the wrong type' },
  @{ c = 'True';  a = $on; m = @('-AuthorizeWrites', 'BUILD'); t = 'not the literal string'; what = 'a mistyped configuration value' },
  @{ c = 'false'; a = $on; m = @(); t = 'do not match'; what = 'writes authorized but the configuration has them off' },
  @{ c = 'false'; a = '{}'; m = @('-AuthorizeWrites', 'BUILD'); t = 'nothing to authorize'; what = '-AuthorizeWrites with writes off' })
foreach ($c in $refused) {
  $r = WritesRun $c.c $c.a $c.m
  Check ($r.Code -eq 10 -and $r.Deploys -eq 0 -and $r.Out -match $c.t) ('11. refused, nothing deployed: ' + $c.what) $r.Out
}
$r = WritesRun 'true' $on @('-AuthorizeWrites', 'BUILD')
Check ($r.Code -eq 22 -and $r.Deploys -eq 1 -and $r.Out -match 'IN-GAME WRITES NOT AS AUTHORIZED' -and $r.Out -notmatch 'RESULT:') '11. authorized on but the live version reads back off: exit 22' $r.Out
$wx = $r.Fx
$r = Run $wx @('-Rollback', '-RollbackTarget', 'aaaaaaaa', '-AuthorizeWrites', $wx.Build)
Check ($r.Code -eq 2 -and $r.Out -match 'never turns in-game writes on') '11. -AuthorizeWrites never belongs to a rollback' $r.Out
$r = Run $wx @('-LiveCheck', '-AuthorizeWrites', $wx.Build)
Check ($r.Code -eq 2 -and $r.Out -match 'needs -ExpectBuild') '11. a live check expecting writes on has to name the build' $r.Out
$rb = New-Fixture
Set-History $rb @(@{ id = '22222222-2222-4222-8222-222222222222'; tag = 'aaaaaaaa'; writes = 'false' }, @{ id = '33333333-3333-4333-8333-333333333333'; tag = 'bbbbbbbb'; writes = 'true' })
$r = Run $rb @('-Rollback', '-RollbackTarget', 'aaaaaaaa')
Check ($r.Code -eq 0 -and $r.Out -match 'has in-game writes off' -and $r.Out -match 'rollback 22222222-2222-4222-8222-222222222222') '11. from a live version with writes on, the way back to one with them off is given' $r.Out
$r = Run $rb @('-LiveCheck')
Check ($r.Code -eq 22 -and $r.Out -match 'IN-GAME WRITES OFF NOT CONFIRMED') '11. a live check that was not told to expect writes on reports them' $r.Out
$r = Run $rb @('-LiveCheck', '-ExpectBuild', 'bbbbbbbb', '-AuthorizeWrites', 'bbbbbbbb')
Check ($r.Code -eq 0 -and $r.Out -match 'in-game writes on') '11. told to expect them for that build, it passes' $r.Out
$rc = New-Fixture
Set-History $rc @(@{ id = '22222222-2222-4222-8222-222222222222'; tag = 'aaaaaaaa'; writes = 'true' }, @{ id = '33333333-3333-4333-8333-333333333333'; tag = 'bbbbbbbb'; writes = 'false' })
$r = Run $rc @('-Rollback', '-RollbackTarget', 'aaaaaaaa')
Check ($r.Code -eq 10 -and $r.Out -match 'does not have in-game writes off' -and $r.Out -notmatch 'wrangler\.js" rollback') '11. a rollback never goes to a version with writes on' $r.Out

$fx7d = New-Fixture; $b7d = $fx7d.Build
Set-History $fx7d @(@{ id = '11111111-1111-4111-8111-111111111111'; tag = 'aaaaaaaa' })
$r = Run $fx7d @('-Build', $b7d, '-Deploy', '-AuthorizeDeploy', $b7d, '-ServedBuild', 'deadbeef')
Check ($r.Code -eq 20 -and $r.Out -match 'the admin console shows build "deadbeef"' -and $r.Out -notmatch 'RESULT:') '7. another build in the admin console than the deployed one fails' $r.Out

# ---------- 8. a deploy that cannot name what it replaces is refused before the upload ----------
$fx8 = New-Fixture; $b8 = $fx8.Build
$r = Run $fx8 @('-Build', $b8, '-Deploy', '-AuthorizeDeploy', $b8) 'rb-fail'
Check ($r.Code -eq 10 -and $r.Out -match 'no known version to go back to' -and (RealDeploys $fx8) -eq 0) '8. deployments unreadable: nothing is uploaded' $r.Out
Set-History $fx8 @(@{ id = '11111111-1111-4111-8111-111111111111'; tag = 'aaaaaaaa' })
$r = Run $fx8 @('-Build', $b8, '-Deploy', '-AuthorizeDeploy', $b8) 'rbv-fail'
Check ($r.Code -eq 10 -and $r.Out -match 'no known version to go back to' -and (RealDeploys $fx8) -eq 0) '8. live version unreadable: nothing is uploaded' $r.Out

# ---------- 9. rollback by version id: how production really looks (secret changes left versions without a tag) ----------
$S = @('BUNGIE_API_KEY', 'HASH_KEY')
$bare = '10000000-0000-4000-8000-000000000001'; $half = '20000000-0000-4000-8000-000000000002'; $good = '30000000-0000-4000-8000-000000000003'
$wrOn = '40000000-0000-4000-8000-000000000004'; $split = '50000000-0000-4000-8000-000000000005'; $liveV = '60000000-0000-4000-8000-000000000006'
$fx9 = New-Fixture
Set-History $fx9 @(@{ id = $bare; tag = 'aaaaaaaa' }, @{ id = $half; secrets = @('HASH_KEY') }, @{ id = $good; secrets = $S }, @{ id = $wrOn; secrets = $S; writes = 'true' }, @{ id = $split; secrets = $S; pct = 50 }, @{ id = $liveV; tag = 'bbbbbbbb'; secrets = $S })
$r = Run $fx9 @('-Rollback', '-RollbackVersion', $good)
Check ($r.Code -eq 0 -and $r.Out -match ('wrangler\.js" rollback ' + $good + ' --env production') -and $r.Out -match 'named by you, not inferred') '9. an untagged version named by its id is accepted and printed exactly' $r.Out
Check ($r.Out -match ('-LiveCheck -ExpectVersion ' + $good) -and $r.Out -match 'database is NOT rolled back') '9. it says how to check afterwards and that the database stays' $r.Out
foreach ($t in @(@($bare, 'BUNGIE_API_KEY'), @($half, 'BUNGIE_API_KEY'), @($wrOn, 'in-game writes off'), @($split, 'not in the recent'), @($liveV, 'IS the live version already'), @('99999999-9999-4999-8999-999999999999', 'not in the recent'))) {
  $r = Run $fx9 @('-Rollback', '-RollbackVersion', $t[0])
  Check ($r.Code -eq 10 -and $r.Out -match 'ROLLBACK REFUSED' -and $r.Out -match $t[1] -and $r.Out -notmatch ' rollback [0-9a-f-]{36} --env') ('9. refused, no command printed: ' + $t[1] + ' (' + $t[0].Substring(0, 8) + ')') $r.Out
}
foreach ($m in @('rb-fail', 'rb-notjson')) { foreach ($a in @(@('-Rollback'), @('-Rollback', '-RollbackVersion', $good))) {
  $r = Run $fx9 $a $m
  Check ($r.Code -eq 10 -and $r.Out -match 'the current state is not clear' -and $r.Out -notmatch 'only \d+ deployment|fix forward') ('9. an unreadable list is never reported as "no earlier version": ' + $m + ' ' + ($a -join ' ')) $r.Out
} }
$r = Run $fx9 @('-Rollback', '-RollbackVersion', $half, '-AcceptMissing', 'BUNGIE_API_KEY')
Check ($r.Code -eq 0 -and $r.Out -match 'EXCEPT, accepted by you: secret_text BUNGIE_API_KEY') '9. a missing secret needs the owner to name it, and is shown' $r.Out
# typed at a prompt, PowerShell makes A,B a list; from a file it is one text. Both must work
$env:FAKE_WR_STATE = $fx9.State; $ErrorActionPreference = 'Continue'
$typed = & $psExe -NoProfile -NonInteractive -Command ("& '" + $fx9.Script + "' -Rollback -RollbackVersion " + $bare + " -AcceptMissing BUNGIE_API_KEY,HASH_KEY; exit `$LASTEXITCODE") 2>&1 | Out-String
$typedCode = $LASTEXITCODE; $ErrorActionPreference = 'Stop'; $env:FAKE_WR_STATE = ''
$r = Run $fx9 @('-Rollback', '-RollbackVersion', $bare, '-AcceptMissing', 'BUNGIE_API_KEY,HASH_KEY')
Check ($typedCode -eq 0 -and $typed -match 'accepted by you: secret_text BUNGIE_API_KEY, secret_text HASH_KEY' -and $r.Code -eq 0) '9. two names work typed at a prompt and from a file' ($typed + $r.Out)
$r = Run $fx9 @('-Rollback', '-RollbackVersion', $good)
Check ($r.Out -match '-ExpectBuild <its build id' -and $r.Out -match 'secrets changed since that version, stop') '9. the follow-up check asks for the build an untagged version should serve' $r.Out
$r = Run $fx9 @('-Rollback', '-RollbackTarget', 'aaaaaaaa')
Check ($r.Code -eq 10 -and $r.Out -match 'lacks what the live version has') '9. the same safeguards hold for a target named by its build tag' $r.Out
$r = Run $fx9 @('-Rollback')
Check ($r.Code -eq 10 -and $r.Out -match ($good + '  tag: \(no tag\)') -and $r.Out -match '-RollbackVersion <that version id>') '9. without a target every candidate is listed, tagged or not' $r.Out
$fx9b = New-Fixture
Set-History $fx9b @(@{ id = $bare; tag = 'aaaaaaaa'; secrets = $S }, @{ id = $good; tag = 'aaaaaaaa'; secrets = $S }, @{ id = $liveV; tag = 'bbbbbbbb'; secrets = $S })
$r = Run $fx9b @('-Rollback', '-RollbackTarget', 'aaaaaaaa')
Check ($r.Code -eq 10 -and $r.Out -match '2 earlier versions carry build tag' -and $r.Out -match 'Name the exact one with -RollbackVersion') '9. a tag on two earlier versions is ambiguous and refused' $r.Out
Check (@(Calls $fx9 | Where-Object { $_.args -contains 'rollback' }).Count -eq 0) '9. rollback is never run'
foreach ($a in @(@('-Rollback', '-RollbackVersion', '--help'), @('-Rollback', '-RollbackVersion', $good, '-RollbackTarget', 'aaaaaaaa'), @('-RollbackVersion', $good), @('-Rollback', '-Build', 'aaaaaaaa'), @('-LiveCheck', '-Rollback'), @('-ExpectVersion', $good), @('-Rollback', '-ExpectBuild', 'aaaaaaaa'), @('-LiveCheck', '-ExpectBuild', 'v1.2'), @('-LiveCheck', '-AcceptMissing', 'X'), @('-Rollback', '-RollbackVersion', $good, '-AcceptMissing', 'a=b'))) {
  $n = @(Calls $fx9).Count; $r = Run $fx9 $a
  Check ($r.Code -ne 0 -and @(Calls $fx9).Count -eq $n) ('9. bad use asks Cloudflare nothing: ' + ($a -join ' ')) $r.Out
}

# ---------- 10. the live check changes nothing ----------
$r = Run $fx9 @('-LiveCheck', '-ExpectVersion', $liveV)
Check ($r.Code -eq 0 -and $r.Out -match 'LIVE CHECK PASSED\. NOTHING WAS CHANGED' -and $r.Out -match $liveV -and $r.Out -match 'build tag: bbbbbbbb') '10. names the live version and passes' $r.Out
Check (@(AccessCalls $fx9)[-1].args -contains 'bbbbbbbb') '10. a tagged version must also be the build the site serves'
$r = Run $fx9 @('-LiveCheck', '-ExpectVersion', $good)
Check ($r.Code -eq 20 -and $r.Out -match 'the live version is not') '10. another live version than expected fails' $r.Out
$r = Run $fx9 @('-LiveCheck') -extraEnv @{ FAKE_ACCESS_MODE = 'admin' }
Check ($r.Code -eq 22 -and $r.Out -match 'ADMIN PROTECTION NOT CONFIRMED' -and $r.Out -notmatch 'THE DEPLOYMENT HAPPENED') '10. an open admin console is exit 22, without claiming a deployment' $r.Out
$r = Run $fx9 @('-LiveCheck') 'rb-fail'
Check ($r.Code -eq 20 -and $r.Out -match 'could not be read') '10. an unreadable list is a failure, never a pass' $r.Out
$fx10 = New-Fixture
Set-History $fx10 @(@{ id = $good; secrets = $S })
$r = Run $fx10 @('-LiveCheck')
Check ($r.Code -eq 0 -and $r.Out -match 'build tag: none' -and $r.Out -match 'serves build fakebuild' -and $r.Out -match 'Compare the build it serves') '10. a live version without a tag still passes, and shows the build the site serves' $r.Out
$r = Run $fx10 @('-LiveCheck', '-ExpectVersion', $good, '-ExpectBuild', '905ef605')
Check ($r.Code -eq 0 -and @(AccessCalls $fx10)[-1].args -contains '905ef605' -and $r.Out -match 'serves build 905ef605') '10. after a rollback to an untagged version the served build is checked too' $r.Out
$r = Run $fx9 @('-LiveCheck', '-ExpectBuild', 'cccccccc')
Check ($r.Code -eq 20 -and $r.Out -match 'is build bbbbbbbb, not cccccccc') '10. a tagged version of another build fails' $r.Out
$fx10b = New-Fixture
Set-History $fx10b @(@{ id = $good; tag = 'v1.2'; secrets = $S })
$r = Run $fx10b @('-LiveCheck')
Check ($r.Code -eq 0 -and $r.Out -match 'not a build id' -and @(AccessCalls $fx10b)[-1].args -notcontains 'v1.2') '10. a tag that is not a build id is never used as one' $r.Out
Check (@(Calls $fx9 | Where-Object { $_.args[0] -notin @('deployments', 'versions') }).Count -eq 0) '10. rollback planning and the live check only ever read'

foreach ($p in $made) { Remove-Item -Recurse -Force -LiteralPath $p -ErrorAction SilentlyContinue }
Write-Host "`n$(@($errors).Count) failed"
if (@($errors).Count -gt 0) { exit 1 }
