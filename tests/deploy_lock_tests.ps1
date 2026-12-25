<#
The deployment lock in the two real wrappers (tools/deploy/deploy-staging.ps1, deploy-production.ps1), with real processes: two runs at once,
killed wrappers, stopped uploads, foreign deployments, settling. Everything runs against tests/fake_wrangler.js in throwaway repositories with
their own records folder. No real wrangler, no Cloudflare, no credential. The records themselves: tests/deploy_state_tests.js.
Works in Windows PowerShell 5.1 and PowerShell 7. Process handling differs between the two systems: CI shows Linux, a run on Windows shows
what the owner uses.
#>
param([ValidateSet('staging', 'production')][string[]]$Only = @('staging', 'production'))   # two halves, so that each stays far below the time limit of the page test runner
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$psExe = (Get-Process -Id $PID).Path
$isWin = [IO.Path]::DirectorySeparatorChar -eq '\'
$errors = @()
function Check([bool]$cond, [string]$msg, [string]$detail = '') {
  if ($cond) { Write-Host "ok   $msg" } else { Write-Host "FAIL $msg"; if ($detail) { Write-Host ('     ' + ($detail -replace "`r?`n", "`n     ")) }; $script:errors += $msg }
}
$made = New-Object System.Collections.ArrayList
$utf8 = New-Object System.Text.UTF8Encoding($false)
$OLD = '11111111-1111-4111-8111-111111111111'
# one repository with both wrappers; an older build is live in the environment under test
function New-Fixture([string]$envName, [switch]$Empty) {
  $parent = Join-Path ([IO.Path]::GetTempPath()) ('d2rc-lock-' + [guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $parent | Out-Null; $null = $made.Add($parent)
  $j = (& node -e "const s=require(process.argv[1]),p=require(process.argv[2]);const r=(process.argv[4]==='staging'?s:p).build(process.argv[3]);console.log(JSON.stringify({root:r.root,build:r.build}))" (Join-Path $here 'deploy_staging_fixture.js') (Join-Path $here 'deploy_production_fixture.js') $parent $envName) | Select-Object -Last 1 | ConvertFrom-Json
  $fx = [pscustomobject]@{ Env = $envName; Root = $j.root; Build = $j.build; Home = (Join-Path $parent 'home'); State = (Join-Path $parent 'wr'); Script = (Join-Path $j.root ('tools/deploy/deploy-' + $envName + '.ps1')) }
  New-Item -ItemType Directory -Path $fx.State | Out-Null
  if (-not $Empty) { Add-Foreign $fx $OLD 'aaaaaaaa' 3600 }
  return $fx
}
# a deployment made by somebody else
function Add-Foreign([object]$fx, [string]$id, [string]$tag, [int]$ago = 0) {
  & node -e @'
const fs=require('fs'),p=require('path'),[dir,env,id,given,ago]=process.argv.slice(1),tag=given==='none'?'':given,rd=n=>{const f=p.join(dir,n);return fs.existsSync(f)?JSON.parse(fs.readFileSync(f,'utf8')):[]},at=new Date(Date.now()-ago*1000).toISOString(),T=(name,text)=>({type:'plain_text',name,text});
const v=rd('versions.json'),d=rd('deployments.json');
if(!v.some(x=>x.id===id))v.push({id,annotations:Object.assign({'workers/triggered_by':tag?'version_upload':'secret'},tag?{'workers/tag':tag}:{}),metadata:{created_on:at},resources:{bindings:[T('ENVIRONMENT',env),T('WRITES_ENABLED','false'),T('APP_ORIGIN','https://fx-'+env+'.example.workers.dev'),{type:'d1',name:'DB',id:'db-'+env},{type:'assets',name:'ASSETS'}]}});
d.push({id:'dep-'+d.length+'-'+Math.random().toString(16).slice(2),versions:[{version_id:id,percentage:100}],created_on:at});
fs.writeFileSync(p.join(dir,'versions.json'),JSON.stringify(v));fs.writeFileSync(p.join(dir,'deployments.json'),JSON.stringify(d));
'@ $fx.State $fx.Env $id $tag $ago
}
function Authorize([object]$fx, [string]$over = '{}') {
  $f = [IO.Path]::GetTempFileName(); [IO.File]::WriteAllText($f, $over)
  $id = & node -e "const f=require(process.argv[1]); console.log(f.authorize(process.argv[2],process.argv[5],process.argv[3],JSON.parse(require('fs').readFileSync(process.argv[4],'utf8'))))" (Join-Path $here 'deploy_staging_fixture.js') $fx.Root $fx.State $f $fx.Env
  Remove-Item -LiteralPath $f; return ([string]$id).Trim()
}
# starts a wrapper and returns at once
function Start-Run([object]$fx, [string[]]$a, [string]$mode = '', [string]$session = 'test-session-a', [hashtable]$more = @{}) {
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $psExe; $psi.UseShellExecute = $false; $psi.CreateNoWindow = $true; $psi.RedirectStandardOutput = $true; $psi.RedirectStandardError = $true; $psi.RedirectStandardInput = $true
  $psi.Arguments = '-NoProfile -NonInteractive -File "' + $fx.Script + '" ' + ($a -join ' ')
  $psi.EnvironmentVariables['FAKE_WR_STATE'] = $fx.State; $psi.EnvironmentVariables['FAKE_WR_MODE'] = $mode; $psi.EnvironmentVariables['CLAUDE_CODE_SESSION_ID'] = $session
  # its own folder for temporary files: another suite running beside this one counts what is left in the common one
  $own = Join-Path (Split-Path -Parent $fx.State) 'temp'; $null = New-Item -ItemType Directory -Force -Path $own
  foreach ($k in @('TEMP', 'TMP', 'TMPDIR')) { $psi.EnvironmentVariables[$k] = $own }
  foreach ($k in $more.Keys) { $psi.EnvironmentVariables[$k] = $more[$k] }
  $p = [System.Diagnostics.Process]::Start($psi); $p.StandardInput.Close()
  [pscustomobject]@{ P = $p; O = $p.StandardOutput.ReadToEndAsync(); E = $p.StandardError.ReadToEndAsync() }
}
function Wait-Run($r, [int]$sec = 180) {
  if (-not $r.P.WaitForExit($sec * 1000)) { $r.P.Kill(); return [pscustomobject]@{ Code = 'did not end'; Out = '' } }
  $out = ''; if ($r.O.Wait(15000)) { $out = $r.O.Result }; if ($r.E.Wait(2000)) { $out += $r.E.Result }
  [pscustomobject]@{ Code = $r.P.ExitCode; Out = $out }
}
function Run([object]$fx, [string[]]$a, [string]$mode = '', [string]$session = 'test-session-a', [hashtable]$more = @{}) { Wait-Run (Start-Run $fx $a $mode $session $more) }
function Dep([object]$fx, [string]$id) { @('-Build', $fx.Build, '-Deploy', '-AuthorizeDeploy', $fx.Build, '-ServedBuild', $fx.Build, '-Authorization', $id) }
function Uploads([object]$fx) { $f = Join-Path $fx.State 'real.count'; if (Test-Path -LiteralPath $f) { [int](Get-Content -Raw -LiteralPath $f) } else { 0 } }
function Rec([object]$fx, [string]$id) { $f = Join-Path $fx.Home ('attempts/' + $fx.Env + '-' + $id + '.json'); if (Test-Path -LiteralPath $f) { [IO.File]::ReadAllText($f) | ConvertFrom-Json } else { $null } }
# lets the waiting time of an open attempt be over
function Skip-Quiet([object]$fx, [string]$id) {
  & node -e "const fs=require('fs'),f=process.argv[1],o=JSON.parse(fs.readFileSync(f,'utf8'));o.quietUntil=new Date(Date.now()-1000).toISOString();fs.writeFileSync(f,JSON.stringify(o))" (Join-Path $fx.Home ('attempts/' + $fx.Env + '-' + $id + '.json'))
}
function Wait-For([scriptblock]$what, [int]$sec = 90) { $end = (Get-Date).AddSeconds($sec); while ((Get-Date) -lt $end) { if (& $what) { return $true }; Start-Sleep -Milliseconds 200 }; return $false }
function Alive([int]$id) { return [bool](Get-Process -Id $id -ErrorAction SilentlyContinue) }

foreach ($e in $Only) {
  Write-Host "`n== $e =="
  # ---------- 1. a good deployment, and everything that must not follow it ----------
  $fx = New-Fixture $e; $a1 = Authorize $fx
  $r = Run $fx (Dep $fx $a1); $rec = Rec $fx $a1
  Check ($r.Code -eq 0 -and $r.Out -match 'DEPLOYED AND VERIFIED' -and (Uploads $fx) -eq 1 -and $rec.state -eq 'deployed' -and $rec.proof -eq 'version-id' -and $rec.served -eq 'confirmed') "$e 1. one authorization, one deployment, recorded with its version and the served build" ($r.Out + ($rec | ConvertTo-Json))
  $txt = [IO.File]::ReadAllText((Join-Path $fx.Home "attempts/$e-$a1.json"))
  Check ($txt -notmatch 'SYNTHETIC|--config|apiKey|token' -and -not (Test-Path -LiteralPath (Join-Path $fx.Home "attempts/$e-$a1.wrangler"))) "$e 1. the record holds no key, no command line and no wrangler output" $txt
  $r = Run $fx (Dep $fx $a1)
  Check ($r.Code -eq 10 -and $r.Out -match 'used already' -and (Uploads $fx) -eq 1) "$e 1. the same authorization again is refused" $r.Out
  $r = Run $fx (Dep $fx (Authorize $fx))
  Check ($r.Code -eq 10 -and $r.Out -match 'ALREADY LIVE' -and (Uploads $fx) -eq 1) "$e 1. a new authorization for the build that is live already: stopped, nothing sent" $r.Out
  $r = Run $fx (Dep $fx (Authorize $fx ('{"expectLive":"' + $OLD + '"}')))
  Check ($r.Code -eq 10 -and (Uploads $fx) -eq 1) "$e 1. the incident of Dec 24 2026: a second session with its own approval, made before the first deployment, sends nothing" $r.Out

  # ---------- 2. refused before anything is sent, and the authorization stays usable ----------
  $fx = New-Fixture $e
  $r = Run $fx @('-Build', $fx.Build, '-Deploy', '-AuthorizeDeploy', $fx.Build)
  Check ($r.Code -eq 10 -and $r.Out -match '-Authorization <id>') "$e 2. no authorization, no deployment" $r.Out
  $id = Authorize $fx
  $r = Run $fx (Dep $fx $id) '' 'test-session-b'
  Check ($r.Code -eq 10 -and $r.Out -match 'another session') "$e 2. another session cannot use it" $r.Out
  $r = Run $fx (Dep $fx (Authorize $fx '{"issuedAt":"2026-01-01T00:00:00Z","expiresAt":"2026-01-01T01:00:00Z"}'))
  Check ($r.Code -eq 10 -and $r.Out -match 'expired') "$e 2. an expired one is refused" $r.Out
  $r = Run $fx (Dep $fx (Authorize $fx '{"expectLive":"99999999-9999-4999-8999-999999999999"}'))
  Check ($r.Code -eq 10 -and $r.Out -match 'UNEXPECTED LIVE VERSION') "$e 2. another version is live than the owner expects" $r.Out
  $r = Run $fx (Dep $fx $id) 'dryfail'
  Check ($r.Code -eq 10 -and $null -eq (Rec $fx $id)) "$e 2. a failed check does not use the authorization up" $r.Out
  $r = Run $fx (Dep $fx $id) 'foreign-before-last-look'
  Check ($r.Code -eq 10 -and $r.Out -match 'UNEXPECTED LIVE VERSION|ALREADY LIVE' -and (Uploads $fx) -eq 0 -and $null -eq (Rec $fx $id)) "$e 2. somebody deploys while the checks run: seen by the last look, nothing sent" $r.Out

  # ---------- 3. two at once ----------
  $fx = New-Fixture $e; $id = Authorize $fx; $idB = Authorize $fx '{"runner":"test-session-b"}'
  $first = Start-Run $fx (Dep $fx $id) 'tree,hang'
  $started = Wait-For { (Uploads $fx) -eq 1 }
  $second = Run $fx (Dep $fx $idB) '' 'test-session-b'
  Check ($started -and $second.Code -eq 10 -and $second.Out -match 'ANOTHER DEPLOYMENT RUN HOLDS THE LOCK' -and (Uploads $fx) -eq 1) "$e 3. while the first session uploads, a second one with its own valid authorization cannot start" $second.Out
  $q = Run $fx @('-Reconcile'); Check ($q.Code -eq 30 -and $q.Out -match 'HOLDS THE LOCK' -and $q.Out -match 'may still be running' -and $q.Out -notmatch 'nothing was deployed') "$e 3. nor can anybody settle it meanwhile, and it does not claim that nothing was deployed" $q.Out
  $q = Run $fx @('-Reconcile') '' 'test-session-a' @{ NODE_OPTIONS = '--no-warnings' }; Check ($q.Code -eq 30 -and $q.Out -notmatch 'nothing was deployed') "$e 3. the same when settling cannot even begin" $q.Out
  # the wrapper is killed, wrangler lives on: the operating system frees the lock, the open attempt still blocks
  $pids = @([IO.File]::ReadAllText((Join-Path $fx.State 'pids.json')) | ConvertFrom-Json | ForEach-Object { $_ })
  $first.P.Kill(); $null = $first.P.WaitForExit(10000); Start-Sleep -Milliseconds 500
  Check ((Alive $pids[1]) -and (Rec $fx $id).state -eq 'sending') "$e 3. the wrapper is killed: the upload goes on without it, and its attempt is open" ($pids -join ' ')
  $second = Run $fx (Dep $fx $idB) '' 'test-session-b'
  Check ($second.Code -eq 10 -and $second.Out -match 'NOT SETTLED' -and (Uploads $fx) -eq 1) "$e 3. the lock file is free now, the second session is still refused" $second.Out
  Skip-Quiet $fx $id
  $q = Run $fx @('-Reconcile')
  Check ($q.Code -eq 30 -and $q.Out -match 'STILL RUNNING' -and (Rec $fx $id).state -eq 'sending') "$e 3. it cannot be settled while the upload still runs, whatever the clock says" $q.Out
  foreach ($p in $pids) { Stop-Process -Id $p -Force -ErrorAction SilentlyContinue }
  $null = Wait-For { -not (Alive $pids[1]) } 15
  $q = Run $fx @('-Reconcile')
  Check ($q.Code -eq 0 -and $q.Out -match 'SETTLED.*not-deployed' -and (Rec $fx $id).state -eq 'not-deployed') "$e 3. once it is gone and the old version is still live: settled as not deployed" $q.Out
  $q = Run $fx @('-Reconcile'); Check ($q.Code -eq 0 -and $q.Out -match 'NO ATTEMPT IS OPEN') "$e 3. and nothing is open any more" $q.Out
  $r = Run $fx (Dep $fx $id); Check ($r.Code -eq 10 -and $r.Out -match 'used already') "$e 3. the interrupted authorization does not come back to life" $r.Out
  $second = Run $fx (Dep $fx $idB) '' 'test-session-b'
  Check ($second.Code -eq 0 -and (Uploads $fx) -eq 2) "$e 3. the second session's own authorization works now" $second.Out

  # ---------- 4. started at the very same moment with the same authorization ----------
  $fx = New-Fixture $e; $id = Authorize $fx
  $rs = @(1..3 | ForEach-Object { Start-Run $fx (Dep $fx $id) } ) | ForEach-Object { Wait-Run $_ }
  Check ((Uploads $fx) -eq 1 -and @($rs | Where-Object { $_.Code -eq 0 }).Count -eq 1 -and @($rs | Where-Object { $_.Code -eq 10 }).Count -eq 2) "$e 4. three runs at the same moment: one deployment, two refusals" (($rs | ForEach-Object { [string]$_.Code + ' ' + $_.Out }) -join "`n---`n")

  # ---------- 5. stopped after the time limit: the whole process tree ends ----------
  $fx = New-Fixture $e; $id = Authorize $fx
  $r = Run $fx ((Dep $fx $id) + @('-DeployTimeoutSec', '5')) 'tree,hang-uploaded'
  $pids = @([IO.File]::ReadAllText((Join-Path $fx.State 'pids.json')) | ConvertFrom-Json | ForEach-Object { $_ })
  Check ($r.Code -eq 30 -and $r.Out -match 'UNKNOWN OUTCOME' -and $r.Out -match '-Reconcile' -and (Rec $fx $id).state -eq 'sending') "$e 5. a time out is an unknown outcome and stays open" $r.Out
  Check (-not (Alive $pids[0]) -and -not (Alive $pids[1])) "$e 5. both wrangler programs are gone" ($pids -join ' ')
  $q = Run $fx @('-Reconcile'); Check ($q.Code -eq 30 -and $q.Out -match 'TOO EARLY') "$e 5. not settled before the waiting time is over" $q.Out
  $q = Run $fx @('-Build', $fx.Build, '-ReadBackOnly', '-ServedBuild', $fx.Build); Check ($q.Code -eq 0 -and $q.Out -match 'NOT SETTLED') "$e 5. looking is always possible, and says that an attempt is open" $q.Out
  Skip-Quiet $fx $id; $q = Run $fx @('-Reconcile')
  Check ($q.Code -eq 0 -and $q.Out -match 'deployed \(recognized by its build tag' -and (Rec $fx $id).proof -eq 'build-tag' -and (Uploads $fx) -eq 1) "$e 5. it had arrived after all: settled as deployed, without a second upload" $q.Out

  # ---------- 6. somebody else in the last seconds, outside the wrapper: cannot be prevented, is found ----------
  foreach ($m in @('foreign-before', 'foreign-after')) {
    $fx = New-Fixture $e; $id = Authorize $fx
    $r = Run $fx (Dep $fx $id) $m
    Check ($r.Code -eq 20 -and $r.Out -match 'NOT CLEARLY OUR DEPLOYMENT' -and $r.Out -notmatch 'RESULT:' -and (Rec $fx $id).state -eq 'sending') "$e 6. $m`: reported, and open" $r.Out
    Skip-Quiet $fx $id; $q = Run $fx @('-Reconcile'); Check ($q.Code -eq 30 -and $q.Out -match 'NOT CLEAR') "$e 6. $m`: not settled by itself" $q.Out
  }
  $wrong = Authorize $fx ('{"action":"settle","attempt":"' + $id + '","runner":"test-session-b"}')
  $q = Run $fx @('-Reconcile', '-Authorization', $wrong); Check ($q.Code -eq 30 -and $q.Out -match 'another session') "$e 6. nobody settles it with somebody else's authorization" $q.Out
  $ow = Authorize $fx ('{"action":"settle","attempt":"' + $id + '"}')
  $q = Run $fx @('-Reconcile', '-Authorization', $ow); Check ($q.Code -eq 0 -and $q.Out -match 'closed-by-owner' -and (Rec $fx $id).closedBy -eq $ow) "$e 6. the owner settles it" $q.Out

  # ---------- 7. wrangler fails, wrangler does not say what it made ----------
  $fx = New-Fixture $e; $id = Authorize $fx
  $r = Run $fx (Dep $fx $id) 'deployfail'; $r2 = Run $fx (Dep $fx (Authorize $fx))
  Check ($r.Code -eq 30 -and $r2.Code -eq 10 -and $r2.Out -match 'NOT SETTLED' -and (Uploads $fx) -eq 1) "$e 7. a failed upload blocks the next one until it is settled" $r2.Out
  $fx = New-Fixture $e; $id = Authorize $fx
  $r = Run $fx (Dep $fx $id) 'no-report'
  Check ($r.Code -eq 20 -and $r.Out -match 'did not report which version' -and (Rec $fx $id).state -eq 'sending') "$e 7. success without a version id is not taken as proof" $r.Out
  $r = Run $fx @('-Reconcile', '-Build', $fx.Build); $r2 = Run $fx @('-Build', $fx.Build, '-Authorization', $id)
  Check ($r.Code -eq 2 -and $r2.Code -eq 2) "$e 7. meaningless combinations are usage errors" ($r.Out + $r2.Out)

  # an error of the wrapper itself while the upload may be running (put into the throwaway copy)
  $fx = New-Fixture $e; $s = [IO.File]::ReadAllText($fx.Script); $mark = '$script:deployRuns++'
  [IO.File]::WriteAllText($fx.Script, $s.Replace($mark, $mark + "; throw 'simulated error'"), $utf8)
  $fx.Build = (& node -e @'
const cp=require('child_process'),[root,env,s,p]=process.argv.slice(1),g=a=>cp.execFileSync('git',['-c','core.autocrlf=false','-c','core.safecrlf=false','-c','user.name=fx','-c','user.email=fx@example.invalid','-c','commit.gpgsign=false',...a],{cwd:root,encoding:'utf8'});
g(['commit','-qam','x']);const b=g(['rev-parse','--short=8','HEAD']).trim();if(env==='staging')require(s).siteFor(root,b);else require(p).siteForProduction(root,b);console.log(b);
'@ $fx.Root $e (Join-Path $here 'deploy_staging_fixture.js') (Join-Path $here 'deploy_production_fixture.js')).Trim()
  $id = Authorize $fx; $r = Run $fx (Dep $fx $id)
  Check ($r.Code -eq 30 -and $r.Out -match 'simulated error' -and $r.Out -match 'UNKNOWN OUTCOME' -and $r.Out -notmatch 'nothing was deployed' -and (Rec $fx $id).state -eq 'sending') "$e 7. an error during the upload is an unknown outcome, never 'nothing was deployed'" $r.Out

  # ---------- 8. the first deployment ----------
  $fx = New-Fixture $e -Empty; $id = Authorize $fx
  $r = Run $fx (Dep $fx $id) 'never-until-first'
  Check ($r.Code -eq 0 -and $r.Out -match 'expected one \(none\)' -and (Uploads $fx) -eq 1 -and (Rec $fx $id).state -eq 'deployed') "$e 8. never deployed before is a known state, not an unreadable one" $r.Out
}

if ($Only -contains 'production') {
Write-Host "`n== production only =="
# ---------- 9. a live version without a build tag, as every secret change makes one ----------
$V2 = '22222222-2222-4222-8222-222222222222'
foreach ($t in @(@('{}', 'aaaaaaaa', 0, 'deployed', 'the owner and the public page name the same older build: go on'), @('{"liveBuild":null}', 'aaaaaaaa', 10, 'does not say which build', 'the owner did not say which build it is'), @('{}', 'SELF', 10, 'ALREADY LIVE', 'the public page serves the requested build already'),
    @('{}', 'cccccccc', 10, 'UNEXPECTED LIVE BUILD', 'the page serves a third build'), @('{}', 'fakebuild', 10, 'could not be read', 'the page cannot be read'))) {
  $fx = New-Fixture 'production'; Add-Foreign $fx $V2 'none'
  $r = Run $fx (Dep $fx (Authorize $fx $t[0])) '' 'test-session-a' @{ FAKE_ACCESS_BUILD = ([string]$t[1]).Replace('SELF', $fx.Build) }
  Check ($r.Code -eq $t[2] -and $r.Out -match $t[3] -and (Uploads $fx) -eq $(if ($t[2]) { 0 } else { 1 })) ('9. no build tag: ' + $t[4]) $r.Out
}
# ---------- 10. the way back is never blocked ----------
$fx = New-Fixture 'production'; Add-Foreign $fx $V2 'bbbbbbbb' 60; $id = Authorize $fx
$null = Run $fx (Dep $fx $id) 'deploy-then-fail'
$r = Run $fx @('-Rollback', '-RollbackVersion', $V2); Check ($r.Code -eq 0 -and $r.Out -match ('rollback ' + $V2) -and $r.Out -match 'NOT SETTLED') '10. with an open attempt the rollback command is still given' $r.Out
$r = Run $fx @('-LiveCheck'); Check ($r.Code -eq 0 -and $r.Out -match 'NOT SETTLED') '10. and the live check still works' $r.Out
Add-Foreign $fx $V2 'bbbbbbbb'; Skip-Quiet $fx $id   # the owner rolled back
$r = Run $fx @('-Reconcile'); Check ($r.Code -eq 30 -and $r.Out -match 'NOT CLEAR') '10. after a rollback the owner settles the attempt' $r.Out
$r = Run $fx @('-Reconcile', '-Authorization', (Authorize $fx ('{"action":"settle","attempt":"' + $id + '"}'))); $r2 = Run $fx (Dep $fx (Authorize $fx))
Check ($r.Code -eq 0 -and $r2.Code -eq 0) '10. then the same build can be released again with a new approval' ($r.Out + $r2.Out)
# ---------- 11. records that cannot be used ----------
$fx = New-Fixture 'production'; $id = Authorize $fx; [IO.File]::WriteAllText((Join-Path $fx.Home 'tmp'), 'x')
$r = Run $fx (Dep $fx $id); Check ($r.Code -eq 10 -and $r.Out -match 'cannot be written' -and (Uploads $fx) -eq 0) '11. without writable records nothing is deployed' $r.Out
$r = Run $fx @('-LiveCheck'); Check ($r.Code -eq 0 -and $r.Out -match 'records could not be read') '11. looking still works' $r.Out

Import-Module (Join-Path $here '../tools/deploy/deploy-lock.psm1') -Force
Check ((Find-AttemptProcess ('0' * 32) ([DateTime]::UtcNow.ToString('o'))) -ne 'found' -and (Find-AttemptProcess 'x' '') -eq 'unknown') '12. no process: not found; a record without a folder name: unknown'
# programs that start and end all the time must not make the answer "unknown", and a real one is found among them
$noise = New-Object System.Diagnostics.ProcessStartInfo; $noise.FileName = 'node'; $noise.UseShellExecute = $false; $noise.CreateNoWindow = $true
$noise.Arguments = '-e "const c=require(''child_process''),e=Date.now()+15000,go=()=>{if(Date.now()<e)c.spawn(process.execPath,[''-e'',''0'']).on(''exit'',go)};for(let i=0;i<6;i++)go()"'
$np = [System.Diagnostics.Process]::Start($noise); Start-Sleep -Milliseconds 500; $t0 = [DateTime]::UtcNow.AddMinutes(-1).ToString('o')
$ans = @(1..4 | ForEach-Object { Find-AttemptProcess ('0' * 32) $t0 })
Check (@($ans | Where-Object { $_ -ne 'none' }).Count -eq 0) '12. other programs starting and ending do not disturb the search' ($ans -join ' ')
$noise.Arguments = '-e "setTimeout(()=>{},20000)" ' + ('a1' * 16); $lp = [System.Diagnostics.Process]::Start($noise); Start-Sleep -Milliseconds 500
Check ((Find-AttemptProcess ('a1' * 16) $t0) -eq 'found') '12. a process of the attempt is found among them'
foreach ($p in @($lp, $np)) { try { $p.Kill() } catch { } }
$mod = [IO.File]::ReadAllText((Join-Path $here '../tools/deploy/deploy-lock.psm1'))
Check ($mod -notmatch '(?i)Invoke-WebRequest|Invoke-RestMethod|WebClient|CLOUDFLARE_|Remove-Item') '12. the module talks to no network and removes nothing'
Check (-not $isWin -or (Find-AttemptProcess ('0' * 32) '2020-01-01T00:00:00Z') -eq 'none') '12. a restart since the start proves that nothing is left (Windows)'

}
foreach ($d in $made) { try { Remove-Item -Recurse -Force -LiteralPath $d -ErrorAction Stop } catch { Write-Host "note: could not remove $d" } }
if ($errors.Count) { Write-Host ("`n" + $errors.Count + ' check(s) failed'); exit 1 }
Write-Host "`nall deployment lock checks passed"
exit 0
