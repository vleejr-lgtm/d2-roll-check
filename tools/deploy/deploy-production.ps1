<#
Pre-Milestone-06 migration: owner-run PRODUCTION Worker deployment wrapper. Reuses tools/deploy/deploy-
guard.js's own checks (pin, env, digest, bundle, stage, artifact, deployment, version -- unchanged,
environment-agnostic, shared with deploy-staging.ps1) and verify-deploy.js's own argument builder (--env
production, now a supported target under the exact same clean-tree/build-id/HEAD checks staging already
has). The process-invocation helpers below are a deliberate, small, logic-free duplication of deploy-
staging.ps1's own (Invoke-Bounded, Quote-Arg, Show-Output, Invoke-Guard, Test-Bundle, Test-Interactive) --
copied rather than refactoring the already-accepted M16 script, so staging's own tested, reviewed state is
untouched. Everything that actually decides pass/fail (the integrity, digest and read-back checks) comes
from the same deploy-guard.js/verify-deploy.js files staging uses; nothing here reimplements them.

Production-specific, beyond what staging checks:
  - no DPAPI staging-key lookup (secret-store.psm1's key retrieval has nothing to do here: a gatewayReads
    build carries no browser key at all) -- checkNoBrowserKey (tools/deploy/site-inventory.js, PR #160)
    replaces the key fingerprint check staging runs.
  - in-game writes: with "true" in wrangler.toml the run needs -AuthorizeWrites <this build> AND, for a real
    deployment, a one-time authorization whose `writes` field is "on"; the two must match what would be
    deployed, or nothing is sent. The read-back must show the same, else exit 22. A rollback target always
    has writes off, so a rollback never turns them on.
  - WRITES_ENABLED preflight: [env.production.vars].WRITES_ENABLED in wrangler.toml must be the literal
    "false" (or "true" with the authorization above), re-checked here even though build-production-site.ps1
    already checked it at build time -- the two can be minutes apart, and a second check costs nothing.
  - exposure, post-deploy: verify-production-access.js, plain signed out requests. The player site is PUBLIC
    (owner decision, Dec 21 2026) and must really open and serve this build; /admin and /api/admin must be
    stopped by Cloudflare Access itself. Admin protection not confirmed is its own, more severe outcome (exit
    22): act now. The site not working for players is exit 20: decide on a rollback.
  - the DEPLOYED version's own settings, read back from Cloudflare: production, and in-game writes off.
  - the live version is read BEFORE a deploy and printed as the rollback target. A deploy that cannot name
    what it replaces is refused.
  - first-deployment-aware served-build confirmation: on the FIRST deployment ever (checked read-only,
    before anything is uploaded), the admin-console served-build check is explicitly DEFERRED rather than
    attempted -- the admin console is not reliably reachable before Access secrets are entered (it depends
    on ACCESS_TEAM_DOMAIN/ACCESS_AUD), so asking for it inline here would be a deadlock, not a check. The
    owner then provisions secrets under their own explicit authorization, and completes served-build
    confirmation afterward with a separate -ReadBackOnly -ServedBuild run. On any later deployment, secrets
    already exist and this check still runs inline, as before.
  - -Rollback only ever PRINTS the exact `wrangler rollback <version id>` command, never runs it, and only for
    a target you name: -RollbackVersion <version id>, or -RollbackTarget <build tag> when exactly one earlier
    version carries it. `wrangler secret put` makes a new version WITHOUT the build tag, so a live version is
    often known only by its id. The target must have been live in production, not be the live one, have in-game
    writes off, use the same database and address, and hold every secret and binding the live version has (a
    version keeps its own secrets) except names given with -AcceptMissing.
  - -LiveCheck: read-only. What is live, is it safe (writes off), is the site public and the admin private.
    Use it before a release and after a rollback (-ExpectVersion <version id> -ExpectBuild <build id>).
  - no -Target parameter: this script only ever targets production, the same way deploy-staging.ps1 only
    ever targets staging.

  .\tools\deploy\deploy-production.ps1 -Build <build id>                          verification only (default)
  .\tools\deploy\deploy-production.ps1 -Build <build id> -Deploy -AuthorizeDeploy <build id> -Authorization <id>
  .\tools\deploy\deploy-production.ps1 -Build <build id> -ReadBackOnly [-ServedBuild <id>]
  .\tools\deploy\deploy-production.ps1 -Reconcile [-Authorization <id>]           settle an attempt whose outcome was unknown; sends nothing
  .\tools\deploy\deploy-production.ps1 -Rollback [-RollbackVersion <version id> | -RollbackTarget <build id>]
  .\tools\deploy\deploy-production.ps1 -LiveCheck [-ExpectVersion <version id>] [-ExpectBuild <build id>]

What it does, in order (any failure before the real upload is a PRE-DEPLOYMENT failure, exit 10, nothing
deployed): refuses a synchronized checkout, a missing or wrong pinned wrangler, stray .env/.dev.vars files,
WRITES_ENABLED != "false"; reuses verify-deploy.js's checks (clean tree, build id, HEAD match, --strict,
--tag, --define D2CC_BUILD, --env production); checks the already-built .site with checkNoBrowserKey and
the release inventory; fingerprints every deployment input; dry-run compiles and verifies the bundle;
stages the exact file to upload. Stops here unless -Deploy -AuthorizeDeploy <the same build id> was given.
With -Deploy, immediately before the upload it repeats every check and a fresh compile, refuses if anything
changed, sends the already-verified compiled file once (never retried), and verifies again afterward.
Only one run per environment at a time; it needs the owner's one-time authorization, stops when another version is live than the
owner expects or when the build is live already, and an attempt with an unknown outcome blocks the next one until -Reconcile has
settled it (deploy-state.js, deploy-lock.psm1; docs/production-setup.md section 9.9). Live check and read back are never
blocked. -Rollback gives no command while such an attempt is open, while an upload runs or when that cannot be told; no switch changes that.

Exit codes: 0 done and confirmed (or verification/read-back/rollback-plan passed; on a first deployment,
served-build confirmation is explicitly deferred -- see below) | 2 usage | 10 pre-deployment failure,
nothing deployed | 20 DEPLOYED, but a post-deployment check failed (also: the site does not work for players)
| 21 deployed and read back, served build id not confirmed by you | 22 LIVE, but the admin protection or
"in-game writes off" could not be confirmed -- act now, do not treat WRITES_ENABLED="false" as sufficient on
its own for the admin protection | 30 UNKNOWN OUTCOME, or an attempt that is still open: do not retry, look with -ReadBackOnly, settle with
-Reconcile.

Wrangler is run with its own saved login. No Cloudflare credential is read, passed or printed here.
Wrangler is never run in GitHub CI. This wrapper cannot stop an operator who runs wrangler by hand outside
it. The Access policies themselves, the second factor on the admin application and pending D1 migrations stay
manual checks (docs/production-setup.md). Entering secrets (`wrangler secret put --env production`) is its own, separate, owner-run step: each one triggers
Cloudflare's own redeploy of whatever code is ALREADY live, never a rebuild -- see docs/production-setup.md
section 9.2 for the safe order (deploy the verified code with this script FIRST, only then enter secrets,
then -ReadBackOnly once more to confirm the build id is still this one). Works in Windows PowerShell 5.1
and PowerShell 7.
#>
param(
  [string]$Build = '',
  [switch]$Deploy,
  [string]$AuthorizeDeploy = '',
  [string]$Authorization = '',
  [string]$AuthorizeWrites = '',
  [switch]$Reconcile,
  [switch]$ReadBackOnly,
  [string]$ServedBuild = '',
  [switch]$Rollback,
  [string]$RollbackTarget = '',
  [string]$RollbackVersion = '',
  [switch]$LiveCheck,
  [string]$ExpectVersion = '',
  [string]$ExpectBuild = '',
  [string[]]$AcceptMissing = @(),
  [int]$DryRunTimeoutSec = 300,
  [ValidateRange(1, 1800)][int]$DeployTimeoutSec = 600,
  [int]$ReadTimeoutSec = 90
)
$ErrorActionPreference = 'Stop'
$Target = 'production'
$script:code = 10
$script:phase = 'pre'
$script:cleanupFailed = $false
$script:deployRuns = 0
$root = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$app = Join-Path $root 'worker/app'
$guard = Join-Path $PSScriptRoot 'deploy-guard.js'
$verify = Join-Path $PSScriptRoot 'verify-deploy.js'
$records = Join-Path $PSScriptRoot 'deploy-state.js'
Import-Module (Join-Path $PSScriptRoot 'deploy-lock.psm1') -Force
$inventory = Join-Path $PSScriptRoot 'site-inventory.js'

function Say([string]$m) { Write-Host $m }
function Stop-With([int]$c, [string]$m) { $script:code = $c; Say $m; throw 'D2RC-STOP' }
function Stop-Pre([string]$m) {
  if ($Rollback) { Stop-With 10 ('ROLLBACK REFUSED, no command is given and nothing was changed: ' + $m) }
  if ($Reconcile) { Stop-With 30 ("NOTHING WAS SETTLED, AND THIS RUN SENT NOTHING. An earlier attempt may still be running or may have arrived. " + $m) }
  Stop-With 10 ("PRE-DEPLOYMENT FAILURE: nothing was deployed. " + $m)
}

# ---- the same small, logic-free process helpers as deploy-staging.ps1 (duplicated, not shared, so that
# already-accepted script is never touched by this one) ----
function Quote-Arg([string]$a) {
  if ($a -ne '' -and $a -notmatch '[\s"]') { return $a }
  return '"' + ($a -replace '(\\*)"', '$1$1\"' -replace '(\\+)$', '$1$1') + '"'
}
function Invoke-Bounded([string]$File, [string[]]$ArgList, [string]$WorkDir, [int]$TimeoutSec, [switch]$Wrangler, [string]$Report = '') {
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $File
  $psi.Arguments = (($ArgList | ForEach-Object { Quote-Arg $_ }) -join ' ')
  $psi.WorkingDirectory = $WorkDir
  $psi.UseShellExecute = $false
  $psi.RedirectStandardOutput = $true
  $psi.RedirectStandardError = $true
  $psi.CreateNoWindow = $true
  if ($Wrangler) { $psi.EnvironmentVariables['WRANGLER_SEND_METRICS'] = 'false' }
  if ($Report) { $psi.EnvironmentVariables['WRANGLER_OUTPUT_FILE_PATH'] = $Report }   # only the real deploy: wrangler names the version it made there
  $p = [System.Diagnostics.Process]::Start($psi)
  $so = $p.StandardOutput.ReadToEndAsync()
  $se = $p.StandardError.ReadToEndAsync()
  $timed = $false
  if (-not $p.WaitForExit($TimeoutSec * 1000)) {
    $timed = $true
    Stop-ProcessTree $p
    $null = $p.WaitForExit(5000)
  } else { $p.WaitForExit() }
  $out = ''; $err = ''
  if ($so.Wait(5000)) { $out = $so.Result }
  if ($se.Wait(5000)) { $err = $se.Result }
  $exit = if ($timed) { -1 } else { $p.ExitCode }
  $p.Dispose()
  [pscustomobject]@{ ExitCode = $exit; TimedOut = $timed; Out = $out; Err = $err }
}
function Show-Output($r) {
  foreach ($l in (($r.Out + "`n" + $r.Err) -split "`r?`n")) { if ($l.Trim()) { Say ('  | ' + $l) } }
}
function Invoke-Guard([string[]]$GuardArgs, [string]$Helper = $guard) {
  $r = Invoke-Bounded $node (@($Helper) + $GuardArgs) $root 120
  $json = $null
  if ($r.ExitCode -eq 0 -and $r.Out.Trim()) { try { $json = $r.Out.Trim() | ConvertFrom-Json } catch { } }
  [pscustomobject]@{ Ok = ($r.ExitCode -eq 0 -and $null -ne $json); Json = $json; Message = ($r.Err.Trim() + ' ' + $(if ($r.ExitCode -ne 0) { $r.Out.Trim() })).Trim() }
}
function Test-Bundle([string]$Dir) {
  $r = Invoke-Bounded $node @($verify, '--check-bundle', $Dir, '--build', $Build) $root 60
  if ($r.ExitCode -ne 0) { return ($r.Out + ' ' + $r.Err).Trim() }
  return ''
}
function Test-Interactive { try { return ([Environment]::UserInteractive -and -not [Console]::IsInputRedirected) } catch { return $false } }

# ---- the deployment lock: records and decisions in deploy-state.js, the lock itself in deploy-lock.psm1 ----
function Invoke-State([string[]]$StateArgs) { Invoke-Guard $StateArgs $records }
function Open-Lock {
  $rt = Invoke-State $(if ($Reconcile) { @('root', '--start', 'yes') } else { @('root') })
  if (-not $rt.Ok) { Stop-Pre $rt.Message }
  if ($rt.Json.started) { Say ('NOTE: THERE WERE NO DEPLOYMENT RECORDS ON THIS COMPUTER. An empty folder was started: ' + $rt.Json.root + '. If a deployment was made from here before, stop and find the old records first.') }
  $busy = Enter-DeployLock $rt.Json.root $Target
  if ($busy) { Stop-Pre $busy }
}
function Show-OpenAttempt {
  $o = Invoke-State @('show', '--env', $Target)
  if (-not $o.Ok) { Say ('NOTE: the deployment records could not be read: ' + $o.Message); return }
  if ($o.Json.missing) { Say ('NOTE: THERE ARE NO DEPLOYMENT RECORDS ON THIS COMPUTER (' + $o.Json.root + '). If a deployment was made from here before, find out where they went.') }
  foreach ($x in @($o.Json.blocking)) { if ($x) { Say ('NOTE: AN EARLIER DEPLOYMENT IS NOT SETTLED: ' + $x + '. No new deployment and no rollback command is possible until -Reconcile has settled it.') } }
}
# No rollback command while a deployment here runs, is open or is unclear. There is no switch around this, on purpose.
function Assert-NothingOpen {
  $c = Invoke-State @('settled', '--env', $Target)
  if (-not $c.Ok) { Stop-Pre $c.Message }
  $u = Find-Change $Target
  if ($u) { Stop-Pre ($u + '. Wait until it has ended, then look at what is live before you decide again') }
}
function Save-Served([string]$versionId, [string]$Shown) {
  $rt = Invoke-State @('root')
  $busy = if ($rt.Ok) { Enter-DeployLock $rt.Json.root $Target } else { $rt.Message }
  if ($busy) { Say ('NOTE: the served build was not added to the record: ' + $busy); return }
  $null = Invoke-State @('served', '--env', $Target, '--version', $versionId, '--shown', $Shown)
  Exit-DeployLock
}

# ---- production-only: gatewayReads/key-free check (PR #160's checkNoBrowserKey), no DPAPI key lookup ----
function Test-KeyFree {
  $siteCfg = Join-Path $app '.site/config.js'
  if (-not (Test-Path -LiteralPath $siteCfg)) { return 'worker/app/.site/config.js is missing. Build it first with build-production-site.ps1 -Build <id>.' }
  $r = Invoke-Bounded $node @('-e', "const { checkNoBrowserKey } = require(process.argv[1]); const f = checkNoBrowserKey(process.argv[2]); if (f.length) { console.log(JSON.stringify(f)); process.exit(1); }", $inventory, (Join-Path $app '.site')) $app 60
  if ($r.ExitCode -ne 0) { return 'checkNoBrowserKey found: ' + (($r.Out + ' ' + $r.Err).Trim()) }
  return ''
}
# ---- production-only: in-game writes. What wrangler.toml would deploy ('off' or 'on'; anything else is refused), and
# whether this run may go on with it. Re-checked before the upload. The authorization file has to say the same (deploy-state.js) ----
function Get-ConfiguredWrites {
  $toml = Get-Content -Raw -LiteralPath (Join-Path $app 'wrangler.toml')
  $m = [regex]::Match($toml, '\[env\.production\]([\s\S]*?)(?=\n\[env\.(?!production\.)[a-zA-Z0-9_-]+|\z)')
  if (-not $m.Success) { return [pscustomobject]@{ Writes = ''; Error = 'no [env.production] section found in wrangler.toml.' } }
  $all = [regex]::Matches($m.Groups[1].Value, '(?m)^[ \t]*WRITES_ENABLED[ \t]*=[ \t]*"([^"\r\n]*)"')
  $v = if ($all.Count -eq 1) { $all[0].Groups[1].Value } else { $null }
  if ($v -ceq 'false') { return [pscustomobject]@{ Writes = 'off'; Error = '' } }
  if ($v -ceq 'true') { return [pscustomobject]@{ Writes = 'on'; Error = '' } }
  return [pscustomobject]@{ Writes = ''; Error = '[env.production.vars].WRITES_ENABLED is not the literal string "false" or "true", exactly once.' }
}
function Test-Writes {
  $c = Get-ConfiguredWrites
  if ($c.Error) { return $c.Error }
  if ($c.Writes -eq 'off') { if ($AuthorizeWrites) { return '-AuthorizeWrites was given, but [env.production.vars].WRITES_ENABLED is "false". There is nothing to authorize: leave it out.' }; return '' }
  if ($AuthorizeWrites -cne $Build) { return '[env.production.vars].WRITES_ENABLED is "true". A release with in-game writes on needs -AuthorizeWrites with the same build id as -Build, and an authorization that allows writes.' }
  return ''
}
# ---- read-only: does ANY deployment already exist for production? Used BEFORE a deploy to decide whether
# this would be the FIRST one (which changes the post-deploy flow below -- see Test-ServedBuildReachable).
# A nonzero exit is normally treated as Unknown, never as "none exists" -- a connectivity error, a
# permission failure or any other ambiguous answer must never be read as evidence of a first deployment.
# The ONE narrow exception, confirmed against a real Cloudflare account during preflight (Dec 21 2026): a
# Workers script that has never been deployed is not an empty list, it is Cloudflare's own explicit
# "/workers/scripts/<name>/deployments ... This Worker does not exist on your account [code: 10007]"
# error -- a permanent, unambiguous shape, not a flaky one. Only THIS exact, specific signal (the fixed
# error code together with its own wording, not a bare nonzero exit) is recognized as a known "no
# deployment yet" state; every other failure, including a different Cloudflare error code, stays Unknown
# and still blocks a real deploy from treating itself as the first one. ----
function Get-ExistingDeployments([string]$Wrangler) {
  $r = Invoke-Bounded $node @($Wrangler, 'deployments', 'list', '--env', 'production', '--json') $app $ReadTimeoutSec -Wrangler
  if (-not $r.TimedOut -and $r.ExitCode -ne 0) {
    $combined = ($r.Out + ' ' + $r.Err)
    if ($combined -match 'does not exist on your account' -and $combined -match '\[code:\s*10007\]') {
      return [pscustomobject]@{ Exists = $false; Count = 0; Reason = 'no deployment exists yet for env production (Cloudflare confirmed: this Worker script has never been deployed, code 10007, not merely an unreadable answer) -- this would be the FIRST deployment'; Unknown = $false }
    }
  }
  if ($r.TimedOut -or $r.ExitCode -ne 0) { return [pscustomobject]@{ Exists = $false; Count = 0; Reason = 'could not be read (' + $(if ($r.TimedOut) { 'timed out' } else { 'wrangler exited ' + $r.ExitCode }) + ') -- treated as unknown, not as "none exists"'; Unknown = $true } }
  try { $list = $r.Out | ConvertFrom-Json } catch { return [pscustomobject]@{ Exists = $false; Count = 0; Reason = 'the answer was not valid JSON -- treated as unknown, not as "none exists"'; Unknown = $true } }
  if (-not $list -or @($list).Count -eq 0) { return [pscustomobject]@{ Exists = $false; Count = 0; Reason = 'no deployment exists yet for env production -- this would be the FIRST deployment'; Unknown = $false } }
  return [pscustomobject]@{ Exists = $true; Count = @($list).Count; Reason = (@($list).Count.ToString() + ' deployment(s) already exist'); Unknown = $false }
}
# ---- read-only: what is live right now. The one version that receives all traffic, its settings file and its
# build tag, if it has one. ----
$BuildPattern = '^[0-9a-f]{6,40}(-\d+)?$'
$VersionIdPattern = '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
# PowerShell 7 turns a JSON time into a DateTime, whose plain text has no zone
function Iso($t) { if ($t -is [DateTime]) { return $t.ToUniversalTime().ToString('o') } else { return [string]$t } }
function Save-Json([string]$Name, [string]$Text) {
  $f = Join-Path $tmp ($Name + '.json')
  [IO.File]::WriteAllText($f, $Text, (New-Object System.Text.UTF8Encoding($false)))
  return $f
}
function Read-Version([string]$Wrangler, [string]$Vid) {
  if ($Vid -notmatch $VersionIdPattern) { return $null }
  $r = Invoke-Bounded $node @($Wrangler, 'versions', 'view', $Vid, '--env', 'production', '--json') $app $ReadTimeoutSec -Wrangler
  if ($r.TimedOut -or $r.ExitCode -ne 0) { return $null }
  try { $j = $r.Out | ConvertFrom-Json } catch { return $null }
  $tag = if ($j -and $j.annotations -and $j.annotations.'workers/tag') { [string]$j.annotations.'workers/tag' } else { '' }
  return [pscustomobject]@{ VersionId = $Vid; Tag = $tag; File = (Save-Json ('version-' + $Vid) $r.Out) }
}
function Get-Live([string]$Wrangler) {
  $r = Invoke-Bounded $node @($Wrangler, 'deployments', 'list', '--env', 'production', '--json') $app $ReadTimeoutSec -Wrangler
  if ($r.TimedOut -or $r.ExitCode -ne 0) { return [pscustomobject]@{ Ok = $false; ListRead = $false; Rows = @(); Reason = 'the deployment list could not be read (' + $(if ($r.TimedOut) { 'timed out' } else { 'wrangler exited ' + $r.ExitCode }) + ')' } }
  try { $rows = @($r.Out | ConvertFrom-Json) } catch { return [pscustomobject]@{ Ok = $false; ListRead = $false; Rows = @(); Reason = 'the deployment list answer was not valid JSON' } }
  $rows = @($rows | ForEach-Object { $_ } | Where-Object { $_ })   # PowerShell 5.1 hands a JSON array on as one object
  $cur = Invoke-Guard @('deployment', '--file', (Save-Json 'live-deployments' $r.Out))
  if (-not $cur.Ok) { return [pscustomobject]@{ Ok = $false; ListRead = $true; Rows = $rows; Reason = 'the live deployment could not be identified (' + $cur.Message + ')' } }
  $v = Read-Version $Wrangler ([string]$cur.Json.versionId)
  if (-not $v) { return [pscustomobject]@{ Ok = $false; ListRead = $true; Rows = $rows; Reason = 'the live version ' + $cur.Json.versionId + ' could not be read' } }
  return [pscustomobject]@{ Ok = $true; ListRead = $true; Rows = $rows; VersionId = $v.VersionId; Tag = $v.Tag; File = $v.File; Since = (Iso $cur.Json.createdOn) }
}
# ---- -Rollback's own identification. A deployment count, or a build tag by itself, never qualifies a target:
# Cloudflare records a tag for any tagged deploy, this wrapper's or a raw one alike. The target is always the
# owner's own explicit claim, as load-bearing as -AuthorizeDeploy. What the script adds is refusal: a target that
# was never live here, is live now, is ambiguous, has writes on, or lacks secrets the site needs. ----
function Get-RollbackCandidate([string]$Wrangler) {
  $live = Get-Live $Wrangler
  if (-not $live.ListRead) { return [pscustomobject]@{ Ok = $false; Unknown = $true; Reason = $live.Reason } }
  if (@($live.Rows).Count -lt 2) { return [pscustomobject]@{ Ok = $false; Reason = 'only ' + @($live.Rows).Count + ' deployment(s) exist for env production -- there is no distinct previous version to even consider, only the current (or the only-ever) one' } }
  if (-not $live.Ok) { return [pscustomobject]@{ Ok = $false; Unknown = $true; Reason = $live.Reason } }
  # versions that received all traffic at some point, newest first, without the live one
  $ids = @()
  for ($k = @($live.Rows).Count - 1; $k -ge 0; $k--) {
    foreach ($x in @($live.Rows[$k].versions)) { if ($x -and $x.percentage -eq 100 -and [string]$x.version_id -ne $live.VersionId -and $ids -notcontains [string]$x.version_id) { $ids += [string]$x.version_id } }
  }
  if ($RollbackVersion) {
    if ($RollbackVersion -eq $live.VersionId) { return [pscustomobject]@{ Ok = $false; Reason = 'version ' + $RollbackVersion + ' IS the live version already. Check it with -LiveCheck -ExpectVersion ' + $RollbackVersion } }
    if ($ids -notcontains $RollbackVersion) { return [pscustomobject]@{ Ok = $false; Reason = 'version ' + $RollbackVersion + ' is not in the recent env production deployment history that Cloudflare lists -- check the value, or the Cloudflare dashboard, yourself' } }
    $ids = @($RollbackVersion)
  }
  $candidates = @(); $unread = @()
  foreach ($vid in $ids) { $v = Read-Version $Wrangler $vid; if ($v) { $candidates += $v } else { $unread += $vid } }
  if (-not $RollbackVersion -and -not $RollbackTarget) { return [pscustomobject]@{ Ok = $false; NoTargetNamed = $true; Live = $live; Candidates = $candidates; Unread = $unread } }
  $match = @(if ($RollbackVersion) { $candidates } else { $candidates | Where-Object { $_.Tag -ceq $RollbackTarget } })
  if (-not $RollbackVersion -and $unread.Count) { return [pscustomobject]@{ Ok = $false; Unknown = $true; Reason = 'version(s) ' + ($unread -join ', ') + ' could not be read, so a build tag cannot be matched safely. Name the exact one with -RollbackVersion' } }
  if ($match.Count -eq 0) { return [pscustomobject]@{ Ok = $false; Reason = $(if ($RollbackVersion) { 'version ' + $RollbackVersion + ' could not be read' } else { 'no deployment carries build tag "' + $RollbackTarget + '" anywhere in the env production history -- check the value, or the Cloudflare dashboard, yourself' }) } }
  if ($match.Count -gt 1) { return [pscustomobject]@{ Ok = $false; Reason = $match.Count.ToString() + ' earlier versions carry build tag "' + $RollbackTarget + '" (' + (($match | ForEach-Object { $_.VersionId }) -join ', ') + '). Name the exact one with -RollbackVersion' } }
  $t = $match[0]
  $pvArgs = @('production-version', '--file', $t.File, '--id', $t.VersionId, '--live-file', $live.File, '--live-id', $live.VersionId) + $(if ($AcceptMissing) { @('--accept-missing', [string]$AcceptMissing) } else { @() })
  $pv = Invoke-Guard $pvArgs
  if (-not $pv.Ok) { return [pscustomobject]@{ Ok = $false; Reason = $pv.Message } }
  return [pscustomobject]@{ Ok = $true; VersionId = $t.VersionId; Tag = $t.Tag; Live = $live; Accepted = @($pv.Json.accepted | Where-Object { $_ }); Extra = @($pv.Json.extra | Where-Object { $_ }) }
}
# ---- credential-free: is production exposed exactly as intended? The site public and serving this build, the
# admin console and its API stopped by Cloudflare Access. verify-production-access.js against this build's own
# APP_ORIGIN from wrangler.toml. Anything but a clear answer counts as admin protection NOT confirmed. ----
function Test-Exposure([string]$ForBuild, [switch]$AdminOnly, [switch]$NoWait) {
  $toml = Get-Content -Raw -LiteralPath (Join-Path $app 'wrangler.toml')
  $m = [regex]::Match($toml, '\[env\.production\]([\s\S]*?)(?=\n\[env\.(?!production\.)[a-zA-Z0-9_-]+|\z)')
  $om = if ($m.Success) { [regex]::Match($m.Groups[1].Value, 'APP_ORIGIN\s*=\s*"https://([^"/]+)/?"') } else { $null }
  if (-not $om -or -not $om.Success) { return [pscustomobject]@{ Admin = $false; Site = $false; Maintenance = $false; Detail = '[env.production.vars].APP_ORIGIN is missing or not an https address, so there is nothing to check.' } }
  $a = @((Join-Path $PSScriptRoot 'verify-production-access.js'), '--host', $om.Groups[1].Value, '--wait', $(if ($NoWait) { '0' } else { '60' }))
  if ($ForBuild) { $a += @('--build', $ForBuild) }
  if ($AdminOnly) { $a += '--admin-only' }
  $r = Invoke-Bounded $node $a $app ($ReadTimeoutSec + 150)
  $code = if ($r.TimedOut) { -1 } else { $r.ExitCode }
  return [pscustomobject]@{ Admin = ($code -eq 0 -or $code -eq 4 -or $code -eq 5); Site = ($code -eq 0); Maintenance = ($code -eq 5); Detail = ($r.Out + ' ' + $r.Err).Trim() }
}
function Confirm-Production([string]$VersionFile, [string]$VersionId, [string]$ForBuild, [switch]$AdminOnly, [string]$Happened, [string]$Back, [string]$Writes = 'off') {
  $pv = Invoke-Guard @('production-version', '--file', $VersionFile, '--id', $VersionId, '--writes', $Writes)
  if (-not $pv.Ok) {
    $head = if ($Writes -eq 'on') { 'IN-GAME WRITES NOT AS AUTHORIZED FOR THE LIVE VERSION. ' } else { 'IN-GAME WRITES OFF NOT CONFIRMED FOR THE LIVE VERSION. ' }
    Stop-With 22 ($head + $Happened + "ACT NOW: " + $pv.Message + "." + $Back)
  }
  Say ('the live version itself has in-game writes ' + $Writes + ' (read back from Cloudflare)' + $(if ($Writes -eq 'on') { ': what can be sent is decided by the global write switch (docs/write-control.md)' } else { '' }))
  $ex = Test-Exposure $ForBuild -AdminOnly:$AdminOnly
  foreach ($l in ($ex.Detail -split "`r?`n")) { if ($l.Trim()) { Say ('  | ' + $l.Trim()) } }
  if (-not $ex.Admin) { Stop-With 22 ("ADMIN PROTECTION NOT CONFIRMED. " + $Happened + "`nACT NOW: check the Cloudflare Access application for /admin and /api/admin, and if it does not stop the request, DISABLE EXPOSURE NOW -- take the Worker's address offline in the Cloudflare dashboard before doing anything else. WRITES_ENABLED being `"false`" does not make an unprotected admin console safe: it stops in-game writes only.") }
  Say 'admin protection confirmed: Cloudflare Access stops signed out requests to /admin and /api/admin'
  Say '  (a second factor cannot be seen from outside: confirm it yourself when you open the admin console)'
  if ($AdminOnly) { return }
  if ($ex.Maintenance) { Stop-With 20 ("BUNGIE IS IN MAINTENANCE, SO THE SITE COULD NOT BE CONFIRMED. " + $Happened + "Everything else about the public site is as intended. A rollback would not help. Check again with -LiveCheck when Bungie is back.") }
  if (-not $ex.Site) { Stop-With 20 ("THE PUBLIC SITE DOES NOT WORK AS INTENDED FOR PLAYERS. " + $Happened + "The lines marked FAIL above say what." + $Back) }
  Say ('public site confirmed: it opens without a login, carries no Bungie key' + $(if ($ForBuild) { ' and serves build ' + $ForBuild } else { '. Compare the build it serves (above) with your record' }))
}

# ---- read only: the deployments, and the live version's tag. "None" only for the one answer that means: never deployed ----
$NeverDeployed = 'does not exist on your account[\s\S]*\[code:\s*10007\]'
function Read-Deployments([string]$Name) {
  $x = Invoke-Bounded $node @($wr, 'deployments', 'list', '--env', $Target, '--json') $app $ReadTimeoutSec -Wrangler
  if ($x.TimedOut -or $x.ExitCode -ne 0) {
    if (-not $x.TimedOut -and ($x.Out + ' ' + $x.Err) -match $NeverDeployed) { return [pscustomobject]@{ None = $true; File = ''; Error = ''; Raw = $x } }
    return [pscustomobject]@{ None = $false; File = ''; Error = $(if ($x.TimedOut) { 'timed out' } else { 'wrangler exited ' + $x.ExitCode }); Raw = $x }
  }
  $f = Join-Path $tmp ('deployments-' + $Name + '.json')
  [IO.File]::WriteAllText($f, $x.Out, (New-Object System.Text.UTF8Encoding($false)))
  if ($x.Out.Trim() -eq '[]') { return [pscustomobject]@{ None = $true; File = $f; Error = ''; Raw = $x } }
  return [pscustomobject]@{ None = $false; File = $f; Error = ''; Raw = $x }
}
function Read-VersionRaw([string]$versionId) { Invoke-Bounded $node @($wr, 'versions', 'view', $versionId, '--env', $Target, '--json') $app $ReadTimeoutSec -Wrangler }
# What deploy-state.js needs to know about what is live. Extra: what stays true as long as the same version is live
function Read-LiveArgs([string]$Name) {
  $d = Read-Deployments $Name
  $nothing = Join-Path $tmp 'unreadable.json'; [IO.File]::WriteAllText($nothing, '')
  if ($d.None) { return [pscustomobject]@{ Error = ''; Args = @('--none'); Extra = @() } }
  if ($d.Error) { return [pscustomobject]@{ Error = $d.Error; Args = @('--file', $nothing); Extra = @() } }
  $g = Invoke-Guard @('deployment', '--file', $d.File)
  if (-not $g.Ok) { return [pscustomobject]@{ Error = $g.Message; Args = @('--file', $nothing); Extra = @() } }
  $v = Read-VersionRaw ([string]$g.Json.versionId)
  $j = $null; if (-not $v.TimedOut -and $v.ExitCode -eq 0) { try { $j = $v.Out | ConvertFrom-Json } catch { } }
  if (-not $j -or [string]$j.id -ne [string]$g.Json.versionId) { return [pscustomobject]@{ Error = 'the live version could not be read'; Args = @('--file', $nothing); Extra = @() } }
  $extra = @(); $tag = [string]$j.annotations.'workers/tag'
  if ($tag) { $extra += @('--tag', $tag) }
  # a secret change makes a live version without a build tag: then the public page has to say which build runs
  if ($tag -cnotmatch $BuildPattern) { $extra += @('--page', (Read-PageBuild)) }
  return [pscustomobject]@{ Error = ''; Args = (@('--file', $d.File) + $extra); Extra = $extra }
}
# the build the public page is stamped with; '' when that cannot be told
function Read-PageBuild {
  $ex = Test-Exposure '' -NoWait
  $m = [regex]::Match($ex.Detail, '(?m)^ok\s+the page is a stamped build: serves build ([0-9a-f]{6,40}(-\d+)?)(\s|$)')
  if ($m.Success) { return $m.Groups[1].Value } else { return '' }
}

$folder = [guid]::NewGuid().ToString('N')
$tmp = Join-Path ([IO.Path]::GetTempPath()) ('d2rc-prod-deploy-' + $folder)
try {
  $node = (Get-Command node -ErrorAction SilentlyContinue).Source
  if (-not $node) { Stop-Pre 'node is not on PATH.' }
  if (@($Rollback, $LiveCheck, $Reconcile, ($Deploy -or $ReadBackOnly -or $Build)).Where({ $_ }).Count -gt 1) { $script:code = 2; Say 'Use one of: -Build, -Rollback, -LiveCheck, -Reconcile.'; throw 'D2RC-STOP' }
  if ($Authorization -and -not ($Deploy -or $Reconcile)) { $script:code = 2; Say '-Authorization belongs to -Deploy or -Reconcile.'; throw 'D2RC-STOP' }
  if ($AuthorizeWrites -and ($Rollback -or $Reconcile)) { $script:code = 2; Say '-AuthorizeWrites never belongs to -Rollback or -Reconcile: a rollback never turns in-game writes on.'; throw 'D2RC-STOP' }
  if ($AuthorizeWrites -and $LiveCheck -and $AuthorizeWrites -cne $ExpectBuild) { $script:code = 2; Say '-LiveCheck with -AuthorizeWrites needs -ExpectBuild with the same build id: it says that writes on are expected for that build.'; throw 'D2RC-STOP' }
  if (($RollbackTarget -or $RollbackVersion) -and -not $Rollback) { $script:code = 2; Say '-RollbackTarget and -RollbackVersion belong to -Rollback.'; throw 'D2RC-STOP' }
  if ($RollbackTarget -and $RollbackVersion) { $script:code = 2; Say 'Give -RollbackTarget or -RollbackVersion, not both.'; throw 'D2RC-STOP' }
  if (($ExpectVersion -or $ExpectBuild) -and -not $LiveCheck) { $script:code = 2; Say '-ExpectVersion and -ExpectBuild belong to -LiveCheck.'; throw 'D2RC-STOP' }
  $AcceptMissing = (@($AcceptMissing | ForEach-Object { [string]$_ -split ',' } | ForEach-Object { $_.Trim() } | Where-Object { $_ }) -join ',')   # A,B typed at a prompt is a list, from a file one text
  if ($AcceptMissing -and -not ($Rollback -and ($RollbackVersion -or $RollbackTarget))) { $script:code = 2; Say '-AcceptMissing belongs to -Rollback with a named target.'; throw 'D2RC-STOP' }
  if ($AcceptMissing -and [string]$AcceptMissing -cnotmatch '^[A-Z][A-Z0-9_]*(,[A-Z][A-Z0-9_]*)*$') { $script:code = 2; Say '-AcceptMissing takes names only, separated by commas. Never a value.'; throw 'D2RC-STOP' }
  if ($ExpectBuild -and $ExpectBuild -notmatch $BuildPattern) { $script:code = 2; Say 'That is not a build id.'; throw 'D2RC-STOP' }
  foreach ($x in @($RollbackVersion, $ExpectVersion)) { if ($x -and $x -notmatch $VersionIdPattern) { $script:code = 2; Say 'That is not a Worker version id (8-4-4-4-12 hexadecimal characters).'; throw 'D2RC-STOP' } }

  if ($LiveCheck) {
    Import-Module (Join-Path $PSScriptRoot 'secret-store.psm1') -Force
    $pin = Invoke-Guard @('pin', '--root', $root)
    if (-not $pin.Ok) { Stop-Pre $pin.Message }
    $ev = Invoke-Guard @('env', '--root', $root)
    if (-not $ev.Ok) { Stop-Pre $ev.Message }
    New-Item -ItemType Directory -Path $tmp | Out-Null
    Show-OpenAttempt
    $live = Get-Live $pin.Json.bin
    if (-not $live.Ok) { Stop-With 20 ('LIVE CHECK FAILED: ' + $live.Reason + '. Nothing was changed.') }
    Say ('live in production: version ' + $live.VersionId + ', since ' + $live.Since)
    $tagIsBuild = $live.Tag -match $BuildPattern
    Say ('build tag: ' + $(if ($live.Tag) { $live.Tag + $(if (-not $tagIsBuild) { ' (not a build id: this version was not made by this wrapper)' }) } else { 'none (a secret change makes a version without a tag; the build it serves is listed below)' }))
    if ($ExpectBuild -and $tagIsBuild -and $live.Tag -ne $ExpectBuild) { Stop-With 20 ('LIVE CHECK FAILED: the live version is build ' + $live.Tag + ', not ' + $ExpectBuild + '. Nothing was changed.') }
    if ($ExpectVersion -and $live.VersionId -ne $ExpectVersion) { Stop-With 20 ('LIVE CHECK FAILED: the live version is not ' + $ExpectVersion + '. Nothing was changed.') }
    Confirm-Production $live.File $live.VersionId $(if ($ExpectBuild) { $ExpectBuild } elseif ($tagIsBuild) { $live.Tag } else { '' }) -Happened '' -Back '' -Writes $(if ($AuthorizeWrites) { 'on' } else { 'off' })
    $script:code = 0
    Say ''
    Say 'RESULT: LIVE CHECK PASSED. NOTHING WAS CHANGED.'
    throw 'D2RC-STOP'
  }

  if ($Rollback) {
    # ---- fail-closed: this never picks a target. Without one named it shows the raw candidates and refuses. ----
    Import-Module (Join-Path $PSScriptRoot 'secret-store.psm1') -Force
    $pin = Invoke-Guard @('pin', '--root', $root)
    if (-not $pin.Ok) { Stop-Pre $pin.Message }
    $wr = $pin.Json.bin
    $ev = Invoke-Guard @('env', '--root', $root)
    if (-not $ev.Ok) { Stop-Pre $ev.Message }
    New-Item -ItemType Directory -Path $tmp | Out-Null
    # nobody deploys while this run looks, and nothing may be open. Checked again just before the command is printed
    Open-Lock
    Assert-NothingOpen
    $cand = Get-RollbackCandidate $wr
    if ($cand.Unknown) { Stop-With 10 ("ROLLBACK REFUSED: the current state is not clear: " + $cand.Reason + ". Check manually in the Cloudflare dashboard before doing anything by hand.") }
    if ($cand.NoTargetNamed) {
      Say ('current deployment: version ' + $cand.Live.VersionId + '  tag: ' + $(if ($cand.Live.Tag) { $cand.Live.Tag } else { '(no tag)' }))
      Say ''
      Say 'ROLLBACK REFUSED: no -RollbackTarget was named. A deployment count or a bare version tag never'
      Say 'qualifies a target by itself -- this script cannot establish, from Cloudflare''s own data alone,'
      Say 'that any of the versions below was itself a VERIFIED deployment (a tag only proves SOME tagged'
      Say 'deploy happened, this wrapper''s own or a raw manual one alike). Candidates on record:'
      foreach ($c in $cand.Candidates) { Say ('  version ' + $c.VersionId + '  tag: ' + $(if ($c.Tag) { $c.Tag } else { '(no tag)' })) }
      foreach ($c in $cand.Unread) { Say ('  version ' + $c + '  (could not be read)') }
      Say ''
      Say 'From your OWN record of what you deployed and verified (console output you kept, or the log in'
      Say 'docs/production-setup.md section 9.7), identify which one above you have independently confirmed was'
      Say 'a verified deployment, then run:'
      Say ('  .\tools\deploy\deploy-production.ps1 -Rollback -RollbackVersion <that version id>')
      Say 'If you cannot identify one with confidence, do not roll back to any of them -- fix forward with a'
      Say 'new, fully re-verified deploy instead, or disable the route/Worker entirely from the Cloudflare'
      Say 'dashboard if even the current state is too much exposure.'
      $script:code = 10
      throw 'D2RC-STOP'
    }
    if (-not $cand.Ok) { Stop-With 10 ("ROLLBACK REFUSED: " + $cand.Reason + ". The fail-closed action here is NOT a rollback -- fix forward with a new, fully re-verified deploy, or disable the route/Worker entirely from the Cloudflare dashboard if even the current state is too much exposure. Never invent a `"previous version`" to roll back to, and `"WRITES_ENABLED`" being `"false`" is no reason this is any less urgent -- it says nothing about read exposure.") }
    Assert-NothingOpen
    Say ('current deployment: version ' + $cand.Live.VersionId)
    Say ('identified rollback target: version ' + $cand.VersionId + ', build tag "' + $(if ($cand.Tag) { $cand.Tag } else { 'none' }) + '" (named by you, not inferred by this script)')
    Say ('checked: it was live here before, has in-game writes off, uses the same database and address, and holds every secret and binding the live version has' + $(if ($cand.Accepted.Count) { ', EXCEPT, accepted by you: ' + ($cand.Accepted -join ', ') }))
    if ($cand.Extra.Count) { Say ('it also has what the live version does not: ' + ($cand.Extra -join ', ')) }
    $cb = if ($cand.Tag -match $BuildPattern) { $cand.Tag } else { '<its build id, from docs/production-setup.md 9.0>' }
    Say ''
    Say 'The database is NOT rolled back. If the release you are leaving applied a migration, stop and read docs/production-setup.md section 9.7.'
    Say 'This check is true only now. Run the command at once, or start this again: it does not see a deployment that begins later.'
    Say 'This script never runs a rollback itself. To roll back to the version identified above, run yourself:'
    Say ('  cd "' + $app + '"')
    Say ('  node "' + $wr + '" rollback ' + $cand.VersionId + ' --env production')
    Say ('Wrangler asks for a reason (any short text) and to confirm: it must name version ' + $cand.VersionId + '.')
    Say 'If it also says that secrets changed since that version, stop unless you know which one and why.'
    Say 'Then check what is really live:'
    Say ('  .\tools\deploy\deploy-production.ps1 -LiveCheck -ExpectVersion ' + $cand.VersionId + ' -ExpectBuild ' + $cb)
    $script:code = 0
    throw 'D2RC-STOP'
  }

  if (-not $Build -and -not $Reconcile) { $script:code = 2; Say 'Give -Build <build id> (or -Rollback, -LiveCheck, -Reconcile).'; throw 'D2RC-STOP' }
  if ($Deploy -and $ReadBackOnly) { $script:code = 2; Say 'Use either -Deploy or -ReadBackOnly, not both.'; throw 'D2RC-STOP' }

  if ($Deploy) {
    $given = $AuthorizeDeploy
    if (-not $given -and (Test-Interactive)) { try { $given = Read-Host ("Type the build id " + $Build + " to authorize the real PRODUCTION deployment") } catch { $given = '' } }
    if ($given -cne $Build) { Stop-Pre 'a real deployment needs explicit authorization: pass -AuthorizeDeploy with the same build id as -Build (or type it when asked).' }
    if (-not $Authorization) { Stop-Pre 'a real deployment also needs the one-time authorization that was issued for it: -Authorization <id>.' }
  }

  Import-Module (Join-Path $PSScriptRoot 'secret-store.psm1') -Force
  if (Test-SyncedDirectoryPath $PSScriptRoot) { Stop-Pre 'this checkout is inside a synchronized directory (OneDrive or similar). Deploy from a non-synchronized path.' }

  $pin = Invoke-Guard @('pin', '--root', $root)
  if (-not $pin.Ok) { Stop-Pre $pin.Message }
  $wr = $pin.Json.bin
  Say ('wrangler: the repository-pinned version ' + $pin.Json.version + ' (never downloaded)')
  $ev = Invoke-Guard @('env', '--root', $root)
  if (-not $ev.Ok) { Stop-Pre $ev.Message }
  New-Item -ItemType Directory -Path $tmp | Out-Null

  if ($Reconcile) {
    # ---- reads what is live and settles an attempt whose outcome was unknown. Changes only local records ----
    Open-Lock
    $o = Invoke-State @('show', '--env', $Target)
    if (-not $o.Ok) { Stop-Pre $o.Message }
    $proc = 'none'
    foreach ($x in @($o.Json.open)) { if ($x) { $q = Find-AttemptProcess ([string]$x.folder) (Iso $x.startedAt); if ($q -eq 'found' -or ($q -eq 'unknown' -and $proc -eq 'none')) { $proc = $q } } }
    $lv = Read-LiveArgs 'reconcile'
    $rc = Invoke-State (@('reconcile', '--env', $Target, '--processes', $proc) + $lv.Args + $(if ($Authorization) { @('--settle', $Authorization) } else { @() }))
    if (-not $rc.Ok) { Stop-With 30 ('STILL OPEN, NOTHING WAS CHANGED: ' + $rc.Message) }
    $script:code = 0
    Say ''
    if ($rc.Json.state -eq 'nothing open') { Say 'RESULT: NO ATTEMPT IS OPEN.'; throw 'D2RC-STOP' }
    Say ('RESULT: SETTLED. Attempt ' + $rc.Json.attempt + ': ' + $rc.Json.state + $(if ($rc.Json.proof -eq 'build-tag') { ' (recognized by its build tag, version ' + $rc.Json.versionId + '; that this very attempt made it is not proven)' }) + $(if ($rc.Json.because) { ' (' + $rc.Json.because + ')' }))
    if ($rc.Json.state -eq 'deployed') { Say ('Now finish the checks: .\tools\deploy\deploy-production.ps1 -Build ' + $rc.Json.build + ' -ReadBackOnly -ServedBuild <the value the admin console shows>') }
    throw 'D2RC-STOP'
  }

  if ($Deploy) {
    # From here to the end of the read-back nobody else deploys. The cheap refusals come first; begin checks everything again.
    Open-Lock
    $hd = Invoke-Bounded (Get-Command git).Source @('rev-parse', 'HEAD') $root 30
    $commit = $hd.Out.Trim()
    if ($hd.ExitCode -ne 0 -or $commit -notmatch '^[0-9a-f]{40}$') { Stop-Pre 'the commit of this checkout could not be read.' }
    $mn = Invoke-Guard @('main', '--root', $root, '--commit', $commit)
    if (-not $mn.Ok) { Stop-Pre $mn.Message }
    $ww = Test-Writes
    if ($ww) { Stop-Pre ('WRITES_ENABLED preflight: ' + $ww) }
    $bind = @('--env', $Target, '--id', $Authorization, '--build', $Build, '--commit', $commit, '--writes', (Get-ConfiguredWrites).Writes)
    $au = Invoke-State (@('check') + $bind)
    if (-not $au.Ok) { Stop-Pre $au.Message }
    $lv = Read-LiveArgs 'first'
    if ($lv.Error) { Stop-Pre ('what is live could not be read (' + $lv.Error + '), so there would be no known version to go back to.') }
    $lk = Invoke-State (@('live') + $bind + $lv.Args)
    if (-not $lk.Ok) { Stop-Pre $lk.Message }
    Say ('authorized: one deployment of ' + $Build + ', valid until ' + (Iso $au.Json.expiresAt) + '; the live version is the expected one (' + $au.Json.expectLive + ')')
  }
  if ($ReadBackOnly) { Show-OpenAttempt }

  $existing = Get-ExistingDeployments $wr
  if ($existing.Unknown) { Say ('NOTE: whether a production deployment already exists ' + $existing.Reason + '.') }
  elseif (-not $existing.Exists) { Say 'NOTE: this would be the FIRST production deployment. There is no previous version to roll back to if something goes wrong -- see docs/production-setup.md section 9.6.' }
  else { Say ('NOTE: ' + $existing.Reason + ' for env production.') }
  if ($Deploy -and $existing.Unknown) { Stop-Pre 'what is live in production could not be read, so there would be no known version to go back to. Fix that first.' }

  $wd = Test-Writes
  if ($wd) { Stop-Pre ('WRITES_ENABLED preflight: ' + $wd + ' Refusing to deploy a production asset while this is not confirmed.') }

  $before = $null
  if ($existing.Exists -and -not $ReadBackOnly) {
    $before = Get-Live $wr
    if ($before.Ok) { Say ('live now, and the way back: version ' + $before.VersionId + ' (tag: ' + $(if ($before.Tag) { $before.Tag } else { 'none' }) + '). Write this id down.') }
    elseif ($Deploy) { Stop-Pre ('the version that is live now could not be read (' + $before.Reason + '), so there would be no known version to go back to.') }
    else { Say ('NOTE: ' + $before.Reason + '. A real deploy would be refused until this can be read.') }
  }

  if ($ReadBackOnly) {
    $idc = Invoke-Guard @('id', '--build', $Build)
    if (-not $idc.Ok) { Stop-Pre $idc.Message }
  } else {
    $pl = Invoke-Guard @('plan', '--root', $root, '--build', $Build, '--env', $Target)
    if (-not $pl.Ok) { Stop-Pre $pl.Message }
    $baseArgs = @($pl.Json.args)
    $kf = Test-KeyFree
    if ($kf) { Stop-Pre ('key-free build check: ' + $kf) }
    Say 'key-free build check: worker/app/.site/config.js has no apiKey field, gatewayReads: true confirmed, no key-shaped value anywhere in the build'
    $invRun = Invoke-Bounded $node @($inventory, (Join-Path $app '.site'), $Build, '--worker') $app 120
    if ($invRun.ExitCode -ne 0) { Show-Output $invRun; Stop-Pre 'the release inventory check of worker/app/.site failed. Rebuild it with build-production-site.ps1 -Build <id>.' }
    Say 'release inventory: clean'
    $d1 = Invoke-Guard @('digest', '--root', $root)
    if (-not $d1.Ok) { Stop-Pre $d1.Message }
    Say ('inputs fingerprinted (' + $d1.Json.siteFiles + ' site files)')
    $dry1 = Join-Path $tmp 'dry1'
    $r = Invoke-Bounded $node (@($wr) + $baseArgs + @('--dry-run', '--outdir', $dry1)) $app $DryRunTimeoutSec -Wrangler
    if ($r.TimedOut -or $r.ExitCode -ne 0) { Show-Output $r; Stop-Pre ('the wrangler dry run ' + $(if ($r.TimedOut) { 'timed out' } else { 'failed' }) + '.') }
    $f = Test-Bundle $dry1
    if ($f) { Stop-Pre ('the compiled Worker bundle is wrong: ' + $f) }
    $b1 = Invoke-Guard @('bundle', '--dir', $dry1)
    if (-not $b1.Ok) { Stop-Pre $b1.Message }
    Say ('dry run: the compiled bundle holds D2CC_BUILD=' + $Build)
    $artDir = Join-Path $tmp 'art'
    $st = Invoke-Guard @('stage', '--from', $dry1, '--to', $artDir)
    if (-not $st.Ok) { Stop-Pre $st.Message }
    $artFile = $st.Json.file
    $a1 = $st.Json.digest
    $rest = @()
    for ($k = 1; $k -lt $baseArgs.Count; $k++) { if ($baseArgs[$k] -eq '--define') { $k++; continue }; $rest += $baseArgs[$k] }
    $upArgs = @('deploy', $artFile, '--config', 'wrangler.toml', '--no-bundle') + $rest
    function Test-UploadDry([string]$name, [string]$what) {
      $o = Join-Path $tmp $name
      $x = Invoke-Bounded $node (@($wr) + $upArgs + @('--dry-run', '--outdir', $o)) $app $DryRunTimeoutSec -Wrangler
      if ($x.TimedOut -or $x.ExitCode -ne 0) { Show-Output $x; Stop-Pre ('the dry run of the exact upload command failed ' + $what + '.') }
      $y = Test-Bundle $o
      if ($y) { Stop-Pre ('the Worker the upload command would send is wrong ' + $what + ': ' + $y) }
      $z = Invoke-Guard @('bundle', '--dir', $o)
      if (-not $z.Ok -or $z.Json.digest -ne $b1.Json.digest) { Stop-Pre ('the upload command would send a different Worker than the verified one ' + $what + '.') }
      $w = Invoke-Guard @('artifact', '--dir', $artDir)
      if (-not $w.Ok) { Stop-Pre ('the upload folder ' + $what + ': ' + $w.Message) }
      if ($w.Json.digest -ne $a1) { Stop-Pre ('the staged Worker file changed ' + $what + '.') }
    }
    Test-UploadDry 'dryU1' 'during verification'
    Say 'dry run of the exact upload command: it sends the verified compiled Worker, no rebuild'
    $stamp = Invoke-Guard @('digest', '--root', $root)
    if (-not $stamp.Ok -or $stamp.Json.digest -ne $d1.Json.digest) { Stop-Pre 'a deployment input changed during the dry runs.' }

    if (-not $Deploy) {
      Say ''
      Say 'RESULT: VERIFIED ONLY. NOTHING WAS DEPLOYED.'
      Say ('To deploy: .\tools\deploy\deploy-production.ps1 -Build ' + $Build + ' -Deploy -AuthorizeDeploy ' + $Build + ' -Authorization <id>' + $(if ($AuthorizeWrites) { ' -AuthorizeWrites ' + $Build + '   (the authorization must allow in-game writes)' } else { '' }))
      $script:code = 0
    } else {
      $wd2 = Test-Writes
      if ($wd2) { Stop-Pre ('WRITES_ENABLED preflight, before the upload: ' + $wd2) }
      $ev2 = Invoke-Guard @('env', '--root', $root)
      if (-not $ev2.Ok) { Stop-Pre ('before the upload: ' + $ev2.Message) }
      $pl2 = Invoke-Guard @('plan', '--root', $root, '--build', $Build, '--env', $Target)
      if (-not $pl2.Ok) { Stop-Pre ('before the upload: ' + $pl2.Message) }
      if ((($pl2.Json.args) -join ' ') -ne ($baseArgs -join ' ')) { Stop-Pre 'the deploy arguments changed after verification.' }
      $kf2 = Test-KeyFree
      if ($kf2) { Stop-Pre ('key-free build check, before the upload: ' + $kf2) }
      $d2 = Invoke-Guard @('digest', '--root', $root)
      if (-not $d2.Ok) { Stop-Pre ('before the upload: ' + $d2.Message) }
      if ($d2.Json.digest -ne $d1.Json.digest) { Stop-Pre 'a deployment input changed after verification (sources, the generated site or the pinned tool). Nothing was uploaded. Verify again.' }
      $dry2 = Join-Path $tmp 'dry2'
      $r = Invoke-Bounded $node (@($wr) + $baseArgs + @('--dry-run', '--outdir', $dry2)) $app $DryRunTimeoutSec -Wrangler
      if ($r.TimedOut -or $r.ExitCode -ne 0) { Show-Output $r; Stop-Pre 'the second dry run, immediately before the upload, failed.' }
      $b2 = Invoke-Guard @('bundle', '--dir', $dry2)
      if (-not $b2.Ok -or $b2.Json.digest -ne $b1.Json.digest) { Stop-Pre 'a fresh compile no longer matches the verified Worker. Nothing was uploaded.' }
      Test-UploadDry 'dryU2' 'immediately before the upload'
      $d2b = Invoke-Guard @('digest', '--root', $root)
      if (-not $d2b.Ok -or $d2b.Json.digest -ne $d1.Json.digest) { Stop-Pre 'a deployment input changed during the last dry runs.' }
      Say 'last check passed: inputs, the fresh compile and the staged upload file all match what was verified'

      # ---- the last look at what is live, then the authorization is used up and the attempt is open, in one step ----
      $ls = Read-Deployments 'last'
      if ($ls.Error) { Stop-Pre ('immediately before the upload, what is live could not be read (' + $ls.Error + ').') }
      $lastArgs = if ($ls.None) { @('--none') } else { @('--file', $ls.File) + $lv.Extra }
      $bg = Invoke-State (@('begin') + $bind + $lastArgs + @('--folder', $folder, '--limit', [string]$DeployTimeoutSec))
      if (-not $bg.Ok) { Stop-Pre $bg.Message }
      $script:phase = 'deploying'

      $real = Join-Path $tmp 'real'
      $since = [DateTime]::UtcNow.ToString('o')
      $script:deployRuns++
      Say 'deploying to PRODUCTION now (one attempt, never retried)'
      $r = Invoke-Bounded $node (@($wr) + $upArgs + @('--outdir', $real)) $app $DeployTimeoutSec -Wrangler -Report $bg.Json.report
      $en = Invoke-State (@('ended', '--env', $Target, '--id', $Authorization) + $(if ($r.TimedOut) { @('--how', 'timeout') } else { @('--how', 'exit', '--code', [string]$r.ExitCode) }))
      if (-not $en.Ok) { Say ('WARNING: the attempt record could not be updated (' + $en.Message + '). It stays open.') }
      Show-Output $r
      if ($r.TimedOut -or $r.ExitCode -ne 0) {
        $why = if ($r.TimedOut) { 'it did not finish within ' + $DeployTimeoutSec + ' seconds and was stopped' } else { 'wrangler exited with code ' + $r.ExitCode }
        Stop-With 30 ("UNKNOWN OUTCOME: " + $why + ". The upload may or may not have happened. It was NOT retried and must not be retried blindly. The attempt stays open and blocks every other deployment to production.`nLook at the real state with: .\tools\deploy\deploy-production.ps1 -Build " + $Build + " -ReadBackOnly`nSettle it, a few minutes later, with: .\tools\deploy\deploy-production.ps1 -Reconcile")
      }
      $script:phase = 'post'
      Say 'wrangler reports the deployment finished. Verifying what was really uploaded...'
      # whose deployment is live? Recorded before anything else is looked at, so a later finding leaves no open attempt behind
      $rb = Read-Deployments 'after'
      $own = if ($rb.File) { Invoke-State @('confirm', '--env', $Target, '--id', $Authorization, '--file', $rb.File) } else { $null }
      if ($own -and $own.Ok) { Say ('this run made version ' + $own.Json.versionId + ', and it is live') }
      $hand = $(if (-not $existing.Exists -and -not $existing.Unknown) { "`nThis was the FIRST production deployment -- there is no previous version to roll back to. See docs/production-setup.md section 9.6 (disable/pause, fix forward, never invent a rollback target)." } else { "`nFix forward with a new build (the same one is refused as already live), or go back: .\tools\deploy\deploy-production.ps1 -Rollback -RollbackVersion " + $before.VersionId + " (it prints the command; this wrapper does neither on its own)." })
      $wa = Invoke-Guard @('artifact', '--dir', $artDir)
      if (-not $wa.Ok -or $wa.Json.digest -ne $a1) { Stop-With 20 ("POST-DEPLOYMENT VERIFICATION FAILED. THE DEPLOYMENT HAPPENED. The staged upload file or its folder changed while the upload ran, so what was sent cannot be proven to be the verified Worker." + $hand) }
      $rf = Test-Bundle $real
      if ($rf) { Stop-With 20 ("POST-DEPLOYMENT VERIFICATION FAILED. THE DEPLOYMENT HAPPENED. The bundle wrangler really uploaded is wrong: " + $rf + $hand) }
      $b3 = Invoke-Guard @('bundle', '--dir', $real)
      if (-not $b3.Ok -or $b3.Json.digest -ne $b1.Json.digest) { Stop-With 20 ("POST-DEPLOYMENT VERIFICATION FAILED. THE DEPLOYMENT HAPPENED. The bundle wrangler really uploaded is not the bundle that was verified." + $hand) }
      $d3 = Invoke-Guard @('digest', '--root', $root)
      if (-not $d3.Ok -or $d3.Json.digest -ne $d1.Json.digest) { Stop-With 20 ("POST-DEPLOYMENT VERIFICATION FAILED. THE DEPLOYMENT HAPPENED. A deployment input changed while the upload ran." + $hand) }
      Say 'the uploaded Worker equals the verified Worker'
    }
  }

  if ($Deploy -or $ReadBackOnly) {
    $script:phase = 'post'
    if (-not $Deploy) { $rb = Read-Deployments 'history' }
    $rbFile = $rb.File
    if (-not $rbFile) { Show-Output $rb.Raw; Stop-With 20 ("POST-DEPLOYMENT VERIFICATION FAILED: wrangler could not read the deployments back. " + $(if ($Deploy) { 'THE DEPLOYMENT HAPPENED.' } else { '' })) }
    $depArgs = @('deployment', '--file', $rbFile)
    if ($Deploy) { $depArgs += @('--since', $since) }
    $dv = Invoke-Guard $depArgs
    if (-not $dv.Ok) { Stop-With 20 ("POST-DEPLOYMENT VERIFICATION FAILED: " + $dv.Message + $(if ($Deploy) { "`nTHE DEPLOYMENT HAPPENED." } else { '' })) }
    if ($Deploy -and -not $own.Ok) { Stop-With 20 ("POST-DEPLOYMENT VERIFICATION FAILED: " + $own.Message + "`nTHE DEPLOYMENT HAPPENED. Check now with -LiveCheck. Settle the attempt, a few minutes later, with -Reconcile.") }
    $versionId = [string]$dv.Json.versionId
    $vr = Read-VersionRaw $versionId
    $vrFile = Join-Path $tmp 'version.json'
    if ($vr.TimedOut -or $vr.ExitCode -ne 0) { Show-Output $vr; Stop-With 20 ("POST-DEPLOYMENT VERIFICATION FAILED: wrangler could not read the deployed version back. " + $(if ($Deploy) { 'THE DEPLOYMENT HAPPENED. ' } else { '' }) + 'Check the Workers dashboard.') }
    [IO.File]::WriteAllText($vrFile, $vr.Out, (New-Object System.Text.UTF8Encoding($false)))
    $verArgs = @('version', '--file', $vrFile, '--id', $versionId, '--build', $Build, '--deployment', (Iso $dv.Json.createdOn))
    if ($Deploy) { $verArgs += @('--since', $since) }
    $rv = Invoke-Guard $verArgs
    if (-not $rv.Ok) { Stop-With 20 ("POST-DEPLOYMENT VERIFICATION FAILED: " + $rv.Message + $(if ($Deploy) { "`nTHE DEPLOYMENT HAPPENED." } else { '' })) }
    Say 'wrangler read-back confirms this exact build is the one deployed'

    # ---- the live version's own settings, then the exposure from outside. Before the first secrets exist the site
    # cannot answer players yet, so a first deployment checks only the admin protection. ----
    $firstDeployment = $Deploy -and -not $existing.Exists -and -not $existing.Unknown
    Confirm-Production $vrFile $versionId $Build -AdminOnly:$firstDeployment -Happened $(if ($Deploy) { 'THE DEPLOYMENT HAPPENED. ' } else { '' }) -Back $(if ($Deploy) { $hand } else { '' }) -Writes $(if ($AuthorizeWrites) { 'on' } else { 'off' })

    Exit-DeployLock   # the automatic part is over: a question to the owner has no time limit
    # ---- served build, via the admin console -- skipped on the FIRST deployment (the admin console is
    # not reliably reachable before Access secrets are entered, since worker/app/src/access.js validates
    # the Access JWT using ACCESS_TEAM_DOMAIN/ACCESS_AUD; asking for it here would be a deadlock, not a
    # check). On any later deployment, secrets already exist from before and this check still runs. ----
    if ($firstDeployment) {
      $script:code = 0
      Say ''
      Say 'RESULT: DEPLOYED, WRANGLER-VERIFIED, ADMIN PROTECTED. SERVED-BUILD CONFIRMATION DEFERRED.'
      Say 'This is the FIRST production deployment -- the admin console is not reachable yet (it needs'
      Say 'ACCESS_TEAM_DOMAIN/ACCESS_AUD, not yet entered), so served-build confirmation cannot happen in'
      Say 'this run without asking for something that cannot exist yet.'
      Say ''
      Say 'NEXT, under your own explicit authorization: enter the Cloudflare secrets now'
      Say '(docs/production-setup.md section 9.2), in order. Each `wrangler secret put ... --env production`'
      Say 'redeploys this SAME verified code with the new secret -- it does not rebuild or accept different'
      Say 'code. Do not deploy anything else until all ten secrets are entered. Then run:'
      Say ('  .\tools\deploy\deploy-production.ps1 -Build ' + $Build + ' -ReadBackOnly -ServedBuild <the value the admin console now shows>')
      Say 'to complete served-build confirmation -- only now possible, with secrets in place.'
      Say 'If that says the version shows no tag: each secret makes a version without one. The build is live, so it is not deployed again. Confirm it with'
      Say ('  .\tools\deploy\deploy-production.ps1 -LiveCheck -ExpectBuild ' + $Build)
    } else {
      $served = $ServedBuild
      if (-not $served -and (Test-Interactive)) { try { $served = Read-Host 'Open the production admin console in a private window, confirm it asks for the second factor, read its Build value and type it here (Enter to skip)' } catch { $served = '' } }
      # Acceptance (served-build confirmation) failing on what is still, at this point, the only
      # deployment ever made is more severe than the same failure later: there is no other known-good
      # state at all to fall back to. Fail closed and say so plainly, rather than the generic message a
      # later deployment's own equivalent failure would get.
      $onlyDeployment = -not $existing.Unknown -and $existing.Exists -and $existing.Count -le 1
      $firstAcceptanceHint = if ($onlyDeployment) { "`nThis is still the only production deployment ever made -- there is no other known-good state to fall back to. DISABLE EXPOSURE NOW (remove the Worker's route, or pause it, from the Cloudflare dashboard) rather than leaving unconfirmed code live and reachable." } else { '' }
      if ($served) { Save-Served $versionId $served }
      if ($served -and $served -cne $Build) { Stop-With 20 ("POST-DEPLOYMENT VERIFICATION FAILED: the admin console shows build ""$served"", not ""$Build"". " + $(if ($Deploy) { 'THE DEPLOYMENT HAPPENED.' } else { '' }) + $firstAcceptanceHint) }
      if (-not $served) { Stop-With 21 ("DEPLOYED AND READ BACK, SERVED BUILD NOT CONFIRMED.`nWrangler shows the right deployment, but nobody confirmed the build id the Worker actually serves. Read it in the production admin console, then run:`n  .\tools\deploy\deploy-production.ps1 -Build $Build -ReadBackOnly -ServedBuild <the value shown>" + $firstAcceptanceHint) }
      Say 'served build id confirmed by you'
      $script:code = 0
      Say ''
      Say ('RESULT: ' + $(if ($Deploy) { 'DEPLOYED AND VERIFIED.' } else { 'READ BACK AND VERIFIED.' }))
      if ($Deploy) {
        Say ('The version it replaced, for a rollback: ' + $before.VersionId)
        Say 'The secrets stay as they are: do not enter them again. Each `wrangler secret put` makes a new version without the build tag.'
      }
    }
  }
} catch {
  if ($_.Exception.Message -ne 'D2RC-STOP') {
    Say ('UNEXPECTED ERROR: ' + $_.Exception.Message)
    if ($script:phase -eq 'deploying') { $script:code = 30; Say 'UNKNOWN OUTCOME: the error happened while the real upload was in flight. It was NOT retried.' }
    elseif ($script:phase -eq 'post') { $script:code = 20; Say 'POST-DEPLOYMENT VERIFICATION FAILED after the deployment happened.' }
    elseif ($Reconcile) { $script:code = 30; Say 'NOTHING WAS SETTLED, AND THIS RUN SENT NOTHING. An earlier attempt may still be running or may have arrived.' }
    else { $script:code = 10; Say 'PRE-DEPLOYMENT FAILURE: nothing was deployed.' }
  }
} finally {
  Exit-DeployLock
  if (Test-Path -LiteralPath $tmp) {
    try { Remove-Item -Recurse -Force -LiteralPath $tmp -ErrorAction Stop }
    catch { Say ('WARNING: cleanup of the temporary directory failed: ' + $_.Exception.Message); $script:cleanupFailed = $true }
    if (Test-Path -LiteralPath $tmp) { Say ('WARNING: the temporary directory still exists, remove it by hand: ' + $tmp); $script:cleanupFailed = $true }
  }
}
if ($script:cleanupFailed) { Say 'CLEANUP FAILED: see the warning above. This does not change the result above.' }
Say ('exit code ' + $script:code)
exit $script:code
