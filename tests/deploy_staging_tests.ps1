<#
05M M16: tests for tools/deploy/deploy-staging.ps1 against a FAKE wrangler (tests/fake_wrangler.js) inside throwaway fixture
repositories with synthetic keys. No real wrangler runs, nothing reaches Cloudflare or Bungie, no credential is read, and
the real repository is never deployed from. Every scenario builds its own fixture so none can affect another.
Works in Windows PowerShell 5.1 and PowerShell 7 (the CI runner uses pwsh on Linux).
#>
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$fixtureJs = Join-Path $here 'deploy_staging_fixture.js'
$psExe = (Get-Process -Id $PID).Path
$isWin = ($PSVersionTable.PSVersion.Major -lt 6) -or ($env:OS -eq 'Windows_NT')
$errors = @()
function Check([bool]$cond, [string]$msg, [string]$detail = '') {
  if ($cond) { Write-Host "ok   $msg" } else { Write-Host "FAIL $msg"; if ($detail) { Write-Host ('     ' + ($detail -replace "`r?`n", "`n     ")) }; $script:errors += $msg }
}
$made = New-Object System.Collections.ArrayList
function New-Fixture([string]$subdir = '') {
  $parent = Join-Path ([IO.Path]::GetTempPath()) ('d2rc-m16-' + [guid]::NewGuid().ToString('N'))
  if ($subdir) { $parent = Join-Path $parent $subdir }
  New-Item -ItemType Directory -Path $parent -Force | Out-Null
  $null = $made.Add($parent)
  $j = (& node $fixtureJs $parent) | Select-Object -Last 1 | ConvertFrom-Json
  $state = Join-Path ([IO.Path]::GetTempPath()) ('d2rc-m16-state-' + [guid]::NewGuid().ToString('N'))
  $null = $made.Add($state)
  [pscustomobject]@{ Root = $j.root; Build = $j.build; State = $state; Script = (Join-Path $j.root 'tools/deploy/deploy-staging.ps1') }
}
# the owner's one-time authorization for this fixture, as the owner's own process would write it. $over changes single fields
function Authorize([object]$fx, [string]$over = '{}') {
  $f = [IO.Path]::GetTempFileName(); [IO.File]::WriteAllText($f, $over)
  $id = & node -e "const f=require(process.argv[1]); console.log(f.authorize(process.argv[2],'staging',process.argv[3],JSON.parse(require('fs').readFileSync(process.argv[4],'utf8'))))" (Join-Path $here 'deploy_staging_fixture.js') $fx.Root $fx.State $f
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
function RealDeploys([object]$fx) { @(Calls $fx | Where-Object { $_.args[0] -eq 'deploy' -and ($_.args -notcontains '--dry-run') }).Count }
function DryRuns([object]$fx) { @(Calls $fx | Where-Object { $_.args[0] -eq 'deploy' -and ($_.args -contains '--dry-run') }).Count }
function Pre([object]$r, [string]$text = '') { ($r.Code -eq 10) -and ($r.Out -match 'PRE-DEPLOYMENT FAILURE: nothing was deployed') -and ((-not $text) -or ($r.Out -match $text)) }

# ---------- static facts about the script ----------
$src = Get-Content -Raw -LiteralPath (Join-Path $here '../tools/deploy/deploy-staging.ps1')
Check ($src -notmatch '\bnpx\b|\bnpm\s+(i|install|ci|exec)\b') 'the wrapper never downloads or installs anything (no npx, no npm install)'
Check ($src -notmatch 'wrangler(\.cmd)?\s+(login|whoami)|CLOUDFLARE_|CF_API') 'no Cloudflare credential or login is touched by the wrapper'
Check ([regex]::Matches($src, "'--outdir', \`$real").Count -eq 1) 'the real deploy is started from exactly one place'

# ---------- 1. verification only is the default and deploys nothing ----------
$fx = New-Fixture; $b = $fx.Build
$before = @(Get-ChildItem -LiteralPath ([IO.Path]::GetTempPath()) -Directory -Filter 'd2rc-deploy-*' -ErrorAction SilentlyContinue | ForEach-Object { $_.Name })
$r = Run $fx @('-Build', $b)
Check ($r.Code -eq 0 -and $r.Out -match 'VERIFIED ONLY\. NOTHING WAS DEPLOYED') 'default mode: verifies and says plainly that nothing was deployed' $r.Out
Check ((RealDeploys $fx) -eq 0 -and (DryRuns $fx) -eq 2) 'default mode: a compile dry run and a dry run of the exact upload command, no real deploy' (($r.Out))
$dry = @(Calls $fx | Where-Object { $_.args -contains '--dry-run' -and $_.args -notcontains '--no-bundle' })[0].args
Check (($dry -contains '--strict') -and ($dry -contains '--tag') -and ($dry[($dry.IndexOf('--tag') + 1)] -ceq $b) -and ($dry[($dry.IndexOf('--define') + 1)] -ceq ("D2CC_BUILD:'" + $b + "'")) -and ($dry -contains '--env') -and ($dry[($dry.IndexOf('--env') + 1)] -ceq 'staging')) 'the compile dry run carries --env staging --strict --tag and the D2CC_BUILD define' ($dry -join ' ')
Check (@(Calls $fx)[0].cwd -match 'worker[\\/]app$') 'wrangler runs from worker/app'
Check ($r.Out -notmatch 'SYNTHETIC') 'no key text is printed'
$after = @(Get-ChildItem -LiteralPath ([IO.Path]::GetTempPath()) -Directory -Filter 'd2rc-deploy-*' -ErrorAction SilentlyContinue | ForEach-Object { $_.Name })
Check (@($after | Where-Object { $before -notcontains $_ }).Count -eq 0) 'temporary bundles are removed after a normal run'

# ---------- 2. pre-deployment refusals, each with no real deploy ----------
$fx = New-Fixture; $r = Run $fx @('-Build', $fx.Build) 'nodefine'
Check ((Pre $r 'typeof D2CC_BUILD') -and (RealDeploys $fx) -eq 0) 'a bundle built without the D2CC_BUILD definition is refused' $r.Out
$fx = New-Fixture; $r = Run $fx @('-Build', $fx.Build) 'wrongstamp'
Check ((Pre $r 'build id') -and (RealDeploys $fx) -eq 0) 'a bundle that holds a different build stamp is refused' $r.Out
$fx = New-Fixture; Set-Content -LiteralPath (Join-Path $fx.Root 'worker/app/src/index.js') -Value '// edited'
$r = Run $fx @('-Build', $fx.Build)
Check ((Pre $r 'uncommitted') -and @(Calls $fx).Count -eq 0) 'a dirty checkout is refused before wrangler is ever run' $r.Out
$fx = New-Fixture; $r = Run $fx @('-Build', 'zz')
Check ((Pre $r) -and @(Calls $fx).Count -eq 0) 'an invalid build id is refused' $r.Out
$fx = New-Fixture; $r = Run $fx @('-Build', ('a' * 41))
Check ((Pre $r) -and @(Calls $fx).Count -eq 0) 'a build id too long for the Worker is refused' $r.Out
$fx = New-Fixture; $r = Run $fx @('-Build', 'deadbeef')
Check ((Pre $r 'does not match HEAD') -and @(Calls $fx).Count -eq 0) 'a build id that is not this checkout''s commit is refused' $r.Out
$fx = New-Fixture; $r = Run $fx @('-Build', $fx.Build, '-Target', 'production')
Check ((Pre $r 'production') -and @(Calls $fx).Count -eq 0) 'a production target is refused' $r.Out
$r = Run $fx @('-Build', $fx.Build, '-Target', 'production', '-Deploy', '-AuthorizeDeploy', $fx.Build)
Check ((Pre $r 'production') -and @(Calls $fx).Count -eq 0) 'a production target is refused even with deployment authorized' $r.Out
$fx = New-Fixture; Remove-Item -LiteralPath (Join-Path $fx.Root 'worker/app/.site/armor.html')
$r = Run $fx @('-Build', $fx.Build)
Check ((Pre $r 'inventory') -and @(Calls $fx).Count -eq 0) 'a generated site that fails the release inventory is refused' $r.Out
$fx = New-Fixture; $inv = (& node -e "const f=require(process.argv[1]);f.siteFor(process.argv[2],process.argv[3],f.PRODUCTION_KEY)" $fixtureJs $fx.Root $fx.Build)
$r = Run $fx @('-Build', $fx.Build)
Check ((Pre $r 'PRODUCTION key') -and @(Calls $fx).Count -eq 0) 'a site built with the production key is refused' $r.Out
$fx = New-Fixture; $inv = (& node -e "const f=require(process.argv[1]);f.siteFor(process.argv[2],process.argv[3],'SOME-OTHER-KEY')" $fixtureJs $fx.Root $fx.Build)
$r = Run $fx @('-Build', $fx.Build)
Check ((Pre $r 'unknown key') -and @(Calls $fx).Count -eq 0) 'a site built with an unknown key is refused' $r.Out
$fx = New-Fixture; Remove-Item -Recurse -Force -LiteralPath (Join-Path $fx.Root 'worker/app/.site')
$r = Run $fx @('-Build', $fx.Build)
Check ((Pre $r) -and @(Calls $fx).Count -eq 0) 'a missing generated site is refused' $r.Out
$fx = New-Fixture; $r = Run $fx @('-Build', $fx.Build) 'dryfail'
Check ((Pre $r 'dry run') -and (RealDeploys $fx) -eq 0) 'a failing wrangler dry run is refused' $r.Out
$fx = New-Fixture; $r = Run $fx @('-Build', $fx.Build, '-Deploy', '-AuthorizeDeploy', $fx.Build) 'dryfail'
Check ((Pre $r 'dry run') -and (RealDeploys $fx) -eq 0) 'a failing dry run stops a deployment run before the upload' $r.Out

# ---------- 3. the wrangler pin ----------
$fx = New-Fixture; $pj = Join-Path $fx.Root 'worker/app/node_modules/wrangler/package.json'
Set-Content -LiteralPath $pj -Value '{"name":"wrangler","version":"9.9.8","bin":{"wrangler":"bin/wrangler.js"}}'
$r = Run $fx @('-Build', $fx.Build)
Check ((Pre $r 'not the pinned 9.9.9') -and @(Calls $fx).Count -eq 0) 'an installed wrangler that is not the pinned version is refused' $r.Out
$fx = New-Fixture; (Get-Content -Raw -LiteralPath (Join-Path $fx.Root 'worker/app/package-lock.json')).Replace('9.9.9', '9.9.7') | Set-Content -LiteralPath (Join-Path $fx.Root 'worker/app/package-lock.json')
$r = Run $fx @('-Build', $fx.Build)
Check ((Pre $r 'package-lock.json has wrangler 9.9.7') -and @(Calls $fx).Count -eq 0) 'a lockfile that disagrees with the pinned wrangler is refused' $r.Out
$fx = New-Fixture; Remove-Item -Recurse -Force -LiteralPath (Join-Path $fx.Root 'worker/app/node_modules')
$r = Run $fx @('-Build', $fx.Build)
Check ((Pre $r 'never downloads') -and @(Calls $fx).Count -eq 0) 'a missing wrangler is refused, never downloaded' $r.Out
$fx = New-Fixture; Set-Content -LiteralPath (Join-Path $fx.Root 'worker/app/.dev.vars') -Value 'X=1'
$r = Run $fx @('-Build', $fx.Build)
Check ((Pre $r '\.dev\.vars') -and @(Calls $fx).Count -eq 0) 'a stray .dev.vars file that wrangler would read is refused' $r.Out
if ($isWin) {
  $fx = New-Fixture 'OneDrive'; $r = Run $fx @('-Build', $fx.Build)
  Check ((Pre $r 'synchronized') -and @(Calls $fx).Count -eq 0) 'a checkout inside a synchronized directory is refused' $r.Out
} else { Write-Host 'note: the synchronized directory check is Windows only (OneDrive paths); skipped on this platform' }

# ---------- 4. explicit deployment authorization ----------
$fx = New-Fixture; $r = Run $fx @('-Build', $fx.Build, '-Deploy')
Check ((Pre $r 'explicit authorization') -and @(Calls $fx).Count -eq 0) '-Deploy without authorization is refused before any work' $r.Out
$fx = New-Fixture; $r = Run $fx @('-Build', $fx.Build, '-Deploy', '-AuthorizeDeploy', 'deadbeef')
Check ((Pre $r 'explicit authorization') -and @(Calls $fx).Count -eq 0) 'authorization for a different build id is refused' $r.Out
$fx = New-Fixture; $r = Run $fx @('-Build', $fx.Build, '-AuthorizeDeploy', $fx.Build)
Check ($r.Code -eq 0 -and $r.Out -match 'VERIFIED ONLY' -and (RealDeploys $fx) -eq 0) 'authorization alone, without -Deploy, still deploys nothing' $r.Out

# ---------- 5. inputs that change after verification ----------
$fx = New-Fixture; $r = Run $fx @('-Build', $fx.Build, '-Deploy', '-AuthorizeDeploy', $fx.Build) 'mutate-on-dry1'
Check ((Pre $r 'changed during the dry runs') -and (RealDeploys $fx) -eq 0) 'a site file changed during the first dry run is caught' $r.Out
$fx = New-Fixture; $r = Run $fx @('-Build', $fx.Build, '-Deploy', '-AuthorizeDeploy', $fx.Build) 'mutate-on-dry2'
Check ((Pre $r 'changed') -and (RealDeploys $fx) -eq 0) 'a site file changed after verification, before the upload, is caught' $r.Out
$fx = New-Fixture; $r = Run $fx @('-Build', $fx.Build, '-Deploy', '-AuthorizeDeploy', $fx.Build) 'second-differs'
Check ((Pre $r 'no longer matches the verified Worker') -and (RealDeploys $fx) -eq 0) 'a fresh compile that differs from the verified one is caught before the upload' $r.Out

# ---------- 6. a good deployment ----------
$fx = New-Fixture; $b = $fx.Build
$r = Run $fx @('-Build', $b, '-Deploy', '-AuthorizeDeploy', $b, '-ServedBuild', $b)
Check ($r.Code -eq 0 -and $r.Out -match 'RESULT: DEPLOYED AND VERIFIED') 'authorized deploy: verified end to end' $r.Out
Check ((RealDeploys $fx) -eq 1 -and (DryRuns $fx) -eq 4) 'authorized deploy: two compile dry runs, two dry runs of the upload command, and exactly one real deploy' $r.Out
$calls = Calls $fx
$dryA = @($calls | Where-Object { $_.args -contains '--dry-run' -and $_.args -contains '--no-bundle' })[-1].args
$real = @($calls | Where-Object { $_.args[0] -eq 'deploy' -and ($_.args -notcontains '--dry-run') })[0].args
function Strip([string[]]$a) { $o = @(); for ($i = 0; $i -lt $a.Count; $i++) { if ($a[$i] -eq '--dry-run') { continue }; if ($a[$i] -eq '--outdir') { $i++; continue }; $o += $a[$i] }; $o -join ' ' }
Check ((Strip $dryA) -ceq (Strip $real)) 'the real deploy has exactly the arguments of the last dry run (apart from the output directory)' ((Strip $dryA) + ' | ' + (Strip $real))
Check (($real -contains '--no-bundle') -and ($real -contains '--config') -and ($real -contains '--strict') -and ($real -notcontains '--define') -and ($real[1] -match 'art[\\/]index\.js$')) 'the real deploy uploads the staged compiled file with --no-bundle, --config and --strict, and rebuilds nothing' ($real -join ' ')
$kinds = @($calls | ForEach-Object { if ($_.args[0] -eq 'deploy') { if ($_.args -contains '--dry-run') { 'dry' } else { 'REAL' } } else { $_.args[0] } }) -join ' '
Check ($kinds -ceq 'deployments dry dry dry dry deployments REAL deployments versions') 'authorized deploy: what is live is read first, once more straight before the upload, and right after it' $kinds
$vcalls = @($calls | Where-Object { $_.args[0] -eq 'versions' })
Check ($vcalls.Count -eq 1 -and ($vcalls[0].args -join ' ') -match '^versions view [0-9a-f-]{36} --env staging --json$') 'authorized deploy: then one read of that exact version, read only, with --env staging' ($vcalls | ForEach-Object { $_.args -join ' ' })
$r2 = Run $fx @('-Build', $b, '-ReadBackOnly', '-ServedBuild', $b)
Check ($r2.Code -eq 0 -and $r2.Out -match 'READ BACK AND VERIFIED') '-ReadBackOnly after a deployment confirms it without deploying again' $r2.Out
Check ((RealDeploys $fx) -eq 1) '-ReadBackOnly never deploys' $r2.Out

# ---------- 7. post-deployment failures are not pre-deployment failures ----------
function Post([object]$r, [string]$text) { ($r.Code -eq 20) -and ($r.Out -match 'POST-DEPLOYMENT VERIFICATION FAILED') -and ($r.Out -notmatch 'PRE-DEPLOYMENT FAILURE') -and ($r.Out -match $text) }
$fx = New-Fixture; $b = $fx.Build; $r = Run $fx @('-Build', $b, '-Deploy', '-AuthorizeDeploy', $b, '-ServedBuild', $b) 'rb-mismatch'
Check ((Post $r 'THE DEPLOYMENT HAPPENED') -and (RealDeploys $fx) -eq 1) 'a read-back that shows a different tag is a post-deployment failure' $r.Out
$fx = New-Fixture; $b = $fx.Build; $r = Run $fx @('-Build', $b, '-Deploy', '-AuthorizeDeploy', $b, '-ServedBuild', $b) 'rb-fail@after'
Check ((Post $r 'THE DEPLOYMENT HAPPENED') -and (RealDeploys $fx) -eq 1) 'a read-back that cannot run is a post-deployment failure' $r.Out
function RB([string]$mode, [string]$text, [string]$label) {
  $fx = New-Fixture; $b = $fx.Build; $r = Run $fx @('-Build', $b, '-Deploy', '-AuthorizeDeploy', $b, '-ServedBuild', $b) $mode
  Check ((Post $r $text) -and (RealDeploys $fx) -eq 1 -and $r.Out -notmatch 'RESULT: DEPLOYED AND VERIFIED') $label $r.Out
}
RB 'rb-notag' 'shows no tag' 'a deployed version with no tag is not accepted'
RB 'dep-tag-only,rb-notag' 'shows no tag' 'a tag only on the deployment (never on the version) cannot satisfy verification'
RB 'rb-split' 'exactly one version' 'a deployment that splits traffic between two versions is refused'
RB 'rb-badpct' '100 percent' 'a deployment sending less than 100 percent to its version is refused'
RB 'rb-badid' 'not a Worker version id' 'a version id that is not a Worker version id is refused before any command uses it'
RB 'rb-novers' 'exactly one version' 'a deployment answer with no versions is refused'
RB 'rb-notime' 'no readable time' 'a deployment answer with no time is refused'
RB 'rb-tie' 'ambiguous' 'two newest deployments with the same time are refused as ambiguous'
RB 'rb-notjson@after' 'not JSON' 'a deployments answer that is not JSON is refused'
RB 'rbv-fail' 'could not read the deployed version' 'a version read that fails is a post-deployment failure'
RB 'rbv-otherid' 'different version' 'an answer for a different version is refused'
RB 'rbv-stale' 'older than this run' 'a deployed version older than this run is refused'
RB 'rbv-future' 'inconsistent' 'a version created after the deployment that uses it is refused'
RB 'rbv-notime' 'no readable creation time' 'a version with no creation time is refused'
RB 'rbv-notjson' 'not JSON' 'a version answer that is not JSON is refused'
RB 'rbv-array' 'not one version' 'a version answer that is a list is refused'
$fx = New-Fixture; $b = $fx.Build; $r = Run $fx @('-Build', $b, '-Deploy', '-AuthorizeDeploy', $b, '-ServedBuild', $b, '-ReadTimeoutSec', '3') 'rbv-hang'
Check ((Post $r 'could not read the deployed version') -and (RealDeploys $fx) -eq 1 -and @(Calls $fx | Where-Object { $_.args[0] -eq 'versions' }).Count -eq 1) 'a version read that hangs is bounded, reported after the deployment, and never retried' $r.Out
$fx = New-Fixture; $b = $fx.Build; $null = Run $fx @('-Build', $b, '-Deploy', '-AuthorizeDeploy', $b, '-ServedBuild', $b)
$r = Run $fx @('-Build', $b, '-ReadBackOnly', '-ServedBuild', $b) 'rbv-stale'
Check (($r.Code -eq 0) -and ($r.Out -match 'READ BACK AND VERIFIED')) '-ReadBackOnly reads an older version as history and still checks its tag' $r.Out
$r = Run $fx @('-Build', $b, '-ReadBackOnly', '-ServedBuild', $b) 'rbv-othertag'
Check (($r.Code -eq 20) -and ($r.Out -match 'POST-DEPLOYMENT VERIFICATION FAILED')) '-ReadBackOnly refuses a version whose tag differs from the build' $r.Out
$fx = New-Fixture; $b = $fx.Build; $r = Run $fx @('-Build', $b, '-Deploy', '-AuthorizeDeploy', $b, '-ServedBuild', $b) 'rb-stale'
Check ((Post $r 'older than this run') -and (RealDeploys $fx) -eq 1) 'a read-back that only shows an old deployment is not accepted' $r.Out
$fx = New-Fixture; $b = $fx.Build; $r = Run $fx @('-Build', $b, '-Deploy', '-AuthorizeDeploy', $b, '-ServedBuild', 'deadbeef')
Check ((Post $r 'admin console shows build') -and (RealDeploys $fx) -eq 1) 'a served build id that differs is a post-deployment failure' $r.Out
$fx = New-Fixture; $b = $fx.Build; $r = Run $fx @('-Build', $b, '-Deploy', '-AuthorizeDeploy', $b)
Check (($r.Code -eq 21) -and ($r.Out -match 'SERVED BUILD NOT CONFIRMED') -and ($r.Out -notmatch 'RESULT: DEPLOYED AND VERIFIED') -and (RealDeploys $fx) -eq 1) 'no served build id given: reported as deployed but NOT confirmed, never as success' $r.Out
$fx = New-Fixture; $b = $fx.Build; $r = Run $fx @('-Build', $b, '-Deploy', '-AuthorizeDeploy', $b, '-ServedBuild', $b) 'real-differs'
Check ((Post $r 'not the bundle that was verified') -and (RealDeploys $fx) -eq 1) 'an uploaded bundle that differs from the verified one is a post-deployment failure' $r.Out
$fx = New-Fixture; $b = $fx.Build; $r = Run $fx @('-Build', $b, '-Deploy', '-AuthorizeDeploy', $b, '-ServedBuild', $b) 'real-nodefine'
Check ((Post $r 'really uploaded is wrong') -and (RealDeploys $fx) -eq 1) 'an uploaded bundle with no build definition is a post-deployment failure' $r.Out
$fx = New-Fixture; $b = $fx.Build; $r = Run $fx @('-Build', $b, '-ReadBackOnly', '-ServedBuild', $b)
Check ((Post $r 'lists no deployment') -and @(Calls $fx).Count -eq 1) '-ReadBackOnly with nothing deployed fails' $r.Out
$r = Run $fx @('-Build', 'zz', '-ReadBackOnly')
Check ((Pre $r) -and @(Calls $fx).Count -eq 1) '-ReadBackOnly refuses an invalid build id' $r.Out

# ---------- 8. unknown outcomes are never retried ----------
$fx = New-Fixture; $b = $fx.Build; $r = Run $fx @('-Build', $b, '-Deploy', '-AuthorizeDeploy', $b, '-ServedBuild', $b) 'deployfail'
Check (($r.Code -eq 30) -and ($r.Out -match 'UNKNOWN OUTCOME') -and ($r.Out -match 'NOT retried|was NOT retried') -and (RealDeploys $fx) -eq 1) 'a failing deploy is an unknown outcome and is attempted exactly once' $r.Out
$fx = New-Fixture; $b = $fx.Build; $r = Run $fx @('-Build', $b, '-Deploy', '-AuthorizeDeploy', $b, '-ServedBuild', $b, '-DeployTimeoutSec', '3') 'hang'
Check (($r.Code -eq 30) -and ($r.Out -match 'UNKNOWN OUTCOME') -and ($r.Out -match 'did not finish within 3 seconds') -and (RealDeploys $fx) -eq 1) 'a deploy that hangs is stopped, reported as an unknown outcome and not retried' $r.Out
$fx = New-Fixture; $b = $fx.Build; $r = Run $fx @('-Build', $b, '-Deploy', '-AuthorizeDeploy', $b, '-ServedBuild', $b) 'deploy-then-fail'
Check (($r.Code -eq 30) -and ($r.Out -match '-ReadBackOnly') -and (RealDeploys $fx) -eq 1) 'a deploy that failed after uploading is still an unknown outcome, with the way to check it' $r.Out
$r2 = Run $fx @('-Build', $b, '-ReadBackOnly', '-ServedBuild', $b)
Check (($r2.Code -eq 0) -and (RealDeploys $fx) -eq 1) 'the unknown outcome can be resolved by reading back, with no second upload' $r2.Out

# ---------- 10. deployment inputs, as bytes on disk (PR 130 review) ----------
function G([object]$fx, [string[]]$a) { $old = $ErrorActionPreference; $ErrorActionPreference = 'Continue'; Push-Location $fx.Root; try { & git -c core.autocrlf=false -c core.safecrlf=false -c user.name=fx -c user.email=fx@example.invalid @a 2>&1 | Out-Null } finally { Pop-Location; $ErrorActionPreference = $old } }
$fx = New-Fixture; G $fx @('update-index', '--assume-unchanged', 'worker/app/src/index.js')
Set-Content -LiteralPath (Join-Path $fx.Root 'worker/app/src/index.js') -Value '// edited behind git status'
$r = Run $fx @('-Build', $fx.Build)
Check ((Pre $r 'assume-unchanged') -and @(Calls $fx).Count -eq 0) 'a source file hidden from git status with assume-unchanged is refused' $r.Out
$fx = New-Fixture; G $fx @('update-index', '--skip-worktree', 'worker/app/wrangler.toml')
Add-Content -LiteralPath (Join-Path $fx.Root 'worker/app/wrangler.toml') -Value '# edited behind git status'
$r = Run $fx @('-Build', $fx.Build)
Check ((Pre $r 'skip-worktree') -and @(Calls $fx).Count -eq 0) 'a config file hidden from git status with skip-worktree is refused' $r.Out
$fx = New-Fixture; Set-Content -LiteralPath (Join-Path $fx.Root 'worker/app/notes.local') -Value 'x'
$r = Run $fx @('-Build', $fx.Build)
Check ((Pre $r 'notes\.local.*not part of the reviewed commit') -and @(Calls $fx).Count -eq 0) 'an ignored file inside worker/app (an unreviewed input) is refused' $r.Out
$fx = New-Fixture; [IO.File]::WriteAllText((Join-Path $fx.Root 'worker/app/wrangler.jsonc'), "{}`n"); G $fx @('add', '-A'); G $fx @('commit', '-qm', 'jsonc'); $nb = (& git -C $fx.Root rev-parse --short=8 HEAD); & node -e "require(process.argv[1]).siteFor(process.argv[2],process.argv[3])" $fixtureJs $fx.Root $nb
$r = Run $fx @('-Build', $nb)
Check ((Pre $r 'wrangler\.jsonc') -and @(Calls $fx).Count -eq 0) 'a second wrangler configuration file next to wrangler.toml is refused' $r.Out
$fx = New-Fixture; New-Item -ItemType Directory -Force -Path (Join-Path $fx.Root 'worker/app/.wrangler/deploy') | Out-Null; Set-Content -LiteralPath (Join-Path $fx.Root 'worker/app/.wrangler/deploy/config.json') -Value '{}'
$r = Run $fx @('-Build', $fx.Build)
Check ((Pre $r 'redirect') -and @(Calls $fx).Count -eq 0) 'a .wrangler/deploy configuration redirect is refused' $r.Out
$fx = New-Fixture; Add-Content -LiteralPath (Join-Path $fx.Root 'worker/app/node_modules/wrangler/bin/wrangler.js') -Value '// same version, different bytes'
$r = Run $fx @('-Build', $fx.Build)
Check ((Pre $r 'integrity manifest') -and @(Calls $fx).Count -eq 0) 'an installed wrangler with the pinned version but different file bytes is refused' $r.Out
$fx = New-Fixture; Remove-Item -LiteralPath (Join-Path $fx.Root 'tools/deploy/wrangler-integrity.json') -Force; G $fx @('commit', '-aqm', 'x')
$r = Run $fx @('-Build', (& git -C $fx.Root rev-parse --short=8 HEAD))
Check ((Pre $r 'wrangler-integrity\.json') -and @(Calls $fx).Count -eq 0) 'a missing wrangler integrity manifest is refused' $r.Out
$fx = New-Fixture; Set-Content -LiteralPath (Join-Path $fx.Root 'worker/app/node_modules/dep-x/package.json') -Value '{"name":"dep-x","version":"1.0.1"}'
$r = Run $fx @('-Build', $fx.Build)
Check ((Pre $r 'dep-x is 1\.0\.1') -and @(Calls $fx).Count -eq 0) 'a dependency installed at a version other than the locked one is refused' $r.Out
$fx = New-Fixture; $lnkTarget = Join-Path ([IO.Path]::GetTempPath()) ('d2rc-lnk-' + [guid]::NewGuid().ToString('N')); New-Item -ItemType Directory -Path $lnkTarget | Out-Null; $null = $made.Add($lnkTarget)
$kind = if ($isWin) { 'Junction' } else { 'SymbolicLink' }
New-Item -ItemType $kind -Path (Join-Path $fx.Root 'worker/app/.site/lnk') -Target $lnkTarget | Out-Null
$r = Run $fx @('-Build', $fx.Build)
Check ((Pre $r 'link or junction|unexpected published') -and @(Calls $fx).Count -eq 0) ('a ' + $kind + ' inside the generated site is refused (the guard itself is unit tested)') $r.Out
$fx = New-Fixture; New-Item -ItemType $kind -Path (Join-Path $fx.Root 'worker/app/src/lnk') -Target $lnkTarget | Out-Null
G $fx @('add', '-A'); G $fx @('commit', '-qm', 'link'); $nb = (& git -C $fx.Root rev-parse --short=8 HEAD); & node -e "require(process.argv[1]).siteFor(process.argv[2],process.argv[3])" $fixtureJs $fx.Root $nb
$r = Run $fx @('-Build', $nb)
Check ((Pre $r 'link or junction') -and @(Calls $fx).Count -eq 0) ('a ' + $kind + ' inside worker/app (a committed link into other files) is refused') $r.Out
# environment: names only, never values
$fx = New-Fixture; $r = Run $fx @('-Build', $fx.Build) '' @{ NODE_OPTIONS = '--no-warnings' }
Check ((Pre $r 'NODE_OPTIONS') -and ($r.Out -notmatch 'no-warnings') -and @(Calls $fx).Count -eq 0) 'NODE_OPTIONS is refused by name and its value is never printed' $r.Out
$fx = New-Fixture; $r = Run $fx @('-Build', $fx.Build) '' @{ CLOUDFLARE_ENV = 'production' }
Check ((Pre $r 'CLOUDFLARE_ENV') -and ($r.Out -notmatch 'production\b.*production') -and @(Calls $fx).Count -eq 0) 'CLOUDFLARE_ENV (it would change the target) is refused' $r.Out
$fx = New-Fixture; $r = Run $fx @('-Build', $fx.Build) '' @{ WRANGLER_API_ENVIRONMENT = 'staging' }
Check ((Pre $r 'WRANGLER_API_ENVIRONMENT') -and @(Calls $fx).Count -eq 0) 'an unlisted WRANGLER_* variable is refused' $r.Out
$fx = New-Fixture; $r = Run $fx @('-Build', $fx.Build) '' @{ CLOUDFLARE_API_TOKEN = 'SYNTHETIC-TOKEN-VALUE'; WRANGLER_SEND_METRICS = 'false' }
Check ($r.Code -eq 10 -and $r.Out -match 'CLOUDFLARE_API_TOKEN' -and $r.Out -notmatch 'SYNTHETIC-TOKEN-VALUE' -and (Calls $fx).Count -eq 0) 'a Cloudflare token variable is refused before wrangler is called at all, and its value is never printed' $r.Out
# the staged file is what gets uploaded
$fx = New-Fixture; $b = $fx.Build; $r = Run $fx @('-Build', $b) 'extra-in-art'
Check ((Pre $r 'exactly index\.js') -and @(Calls $fx).Count -ge 2) 'an extra module beside the staged file (wrangler would upload it too) is refused' $r.Out
$fx = New-Fixture; $b = $fx.Build; $r = Run $fx @('-Build', $b) 'upload-dry-differs'
Check ((Pre $r 'different Worker') -and (RealDeploys $fx) -eq 0) 'an upload command that would send something other than the verified Worker is refused' $r.Out
$fx = New-Fixture; $b = $fx.Build; $r = Run $fx @('-Build', $b) 'dryufail'
Check ((Pre $r 'exact upload command failed') -and (RealDeploys $fx) -eq 0) 'a failing dry run of the exact upload command is refused' $r.Out
$fx = New-Fixture; $b = $fx.Build; $r = Run $fx @('-Build', $b, '-Deploy', '-AuthorizeDeploy', $b) 'tamper-art-dryu2'
Check ((Pre $r 'staged Worker file changed|different Worker') -and (RealDeploys $fx) -eq 0) 'a staged file changed between verification and the upload is refused before any upload' $r.Out
$fx = New-Fixture; $b = $fx.Build; $r = Run $fx @('-Build', $b, '-Deploy', '-AuthorizeDeploy', $b) 'tamper-art-late'
Check ((Pre $r 'staged Worker file changed') -and (RealDeploys $fx) -eq 0) 'a staged file changed after the last dry run read it is caught by its own digest before any upload' $r.Out
$fx = New-Fixture; $b = $fx.Build; $r = Run $fx @('-Build', $b, '-Deploy', '-AuthorizeDeploy', $b) 'mutate-on-dryu2'
Check ((Pre $r 'changed') -and (RealDeploys $fx) -eq 0) 'a site file changed during the last upload dry run is refused' $r.Out
$fx = New-Fixture; $b = $fx.Build; $r = Run $fx @('-Build', $b, '-Deploy', '-AuthorizeDeploy', $b, '-ServedBuild', $b) 'tamper-art-real'
Check ((Post $r 'staged upload file or its folder changed') -and (RealDeploys $fx) -eq 1) 'a staged file that changes while the upload runs is a post-deployment failure' $r.Out

# ---------- 9. cleanup problems are reported ----------
$fx = New-Fixture; $b = $fx.Build; $r = Run $fx @('-Build', $b, '-Deploy', '-AuthorizeDeploy', $b, '-ServedBuild', $b) 'undeletable'
Check (($r.Out -match 'WARNING: cleanup of the temporary directory failed|WARNING: the temporary directory still exists') -and ($r.Out -match 'CLEANUP FAILED') -and ($r.Out -match 'RESULT: DEPLOYED AND VERIFIED') -and $r.Code -eq 0) 'a temporary directory that cannot be removed is reported, and the result is not hidden' $r.Out
$lp = Join-Path $fx.State 'locked.path'
if (Test-Path -LiteralPath $lp) {
  $locked = (Get-Content -Raw -LiteralPath $lp).Trim()
  if ($isWin) { & icacls $locked /reset /t | Out-Null } else { & chmod -R 755 $locked }
  Remove-Item -Recurse -Force -LiteralPath (Split-Path -Parent (Split-Path -Parent $locked)) -ErrorAction SilentlyContinue
}

foreach ($d in $made) { if (-not (Test-Path -LiteralPath $d)) { continue }; try { Remove-Item -Recurse -Force -LiteralPath $d -ErrorAction Stop } catch { Write-Host "note: could not remove $d" } }
if ($errors.Count) { Write-Host ("`n" + $errors.Count + ' check(s) failed'); exit 1 }
Write-Host "`nall deploy-staging checks passed"
exit 0
