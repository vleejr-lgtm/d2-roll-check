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
  - WRITES_ENABLED preflight: refuses unless [env.production.vars].WRITES_ENABLED in wrangler.toml is the
    literal "false", re-checked here even though build-production-site.ps1 already checked it at build
    time -- the two can be minutes apart, and a second check costs nothing.
  - Access protection, post-deploy: reuses verify-production-access.js (PR #160) against this build's own
    APP_ORIGIN -- credential-free, since Access is an edge policy, not something a Worker secret controls.
    A failure here is its own, more severe outcome (exit 22): DISABLE THE WORKER'S EXPOSURE, never treated
    as survivable just because WRITES_ENABLED is "false" (that stops in-game writes only, never read
    exposure or the admin surface).
  - first-deployment-aware served-build confirmation: on the FIRST deployment ever (checked read-only,
    before anything is uploaded), the admin-console served-build check is explicitly DEFERRED rather than
    attempted -- the admin console is not reliably reachable before Access secrets are entered (it depends
    on ACCESS_TEAM_DOMAIN/ACCESS_AUD), so asking for it inline here would be a deadlock, not a check. The
    owner then provisions secrets under their own explicit authorization, and completes served-build
    confirmation afterward with a separate -ReadBackOnly -ServedBuild run. On any later deployment, secrets
    already exist and this check still runs inline, as before.
  - -Rollback: refuses outright, with explicit guidance, unless at least TWO deployments exist (a version
    genuinely distinct from the current one to restore, not just "something exists" -- one deployment alone
    is never enough, since that one IS the current state, not a fallback). Only then does it print (never
    run) the exact `wrangler rollback` command to the previous version.
  - no -Target parameter: this script only ever targets production, the same way deploy-staging.ps1 only
    ever targets staging.

  .\tools\deploy\deploy-production.ps1 -Build <build id>                          verification only (default)
  .\tools\deploy\deploy-production.ps1 -Build <build id> -Deploy -AuthorizeDeploy <build id>
  .\tools\deploy\deploy-production.ps1 -Build <build id> -ReadBackOnly [-ServedBuild <id>]
  .\tools\deploy\deploy-production.ps1 -Rollback

What it does, in order (any failure before the real upload is a PRE-DEPLOYMENT failure, exit 10, nothing
deployed): refuses a synchronized checkout, a missing or wrong pinned wrangler, stray .env/.dev.vars files,
WRITES_ENABLED != "false"; reuses verify-deploy.js's checks (clean tree, build id, HEAD match, --strict,
--tag, --define D2CC_BUILD, --env production); checks the already-built .site with checkNoBrowserKey and
the release inventory; fingerprints every deployment input; dry-run compiles and verifies the bundle;
stages the exact file to upload. Stops here unless -Deploy -AuthorizeDeploy <the same build id> was given.
With -Deploy, immediately before the upload it repeats every check and a fresh compile, refuses if anything
changed, sends the already-verified compiled file once (never retried), and verifies again afterward.

Exit codes: 0 done and confirmed (or verification/read-back/rollback-plan passed; on a first deployment,
served-build confirmation is explicitly deferred -- see below) | 2 usage | 10 pre-deployment failure,
nothing deployed | 20 DEPLOYED, but a post-deployment check failed | 21 deployed and read back, served
build id not confirmed by you | 22 DEPLOYED, but Access protection could not be confirmed -- disable the
Worker's exposure now, do not treat WRITES_ENABLED="false" as sufficient on its own | 30 UNKNOWN OUTCOME:
do not retry, run -ReadBackOnly.

Wrangler is run with its own saved login. No Cloudflare credential is read, passed or printed here.
Wrangler is never run in GitHub CI. This wrapper cannot stop an operator who runs wrangler by hand outside
it. Cloudflare Access and pending D1 migrations stay manual checks (docs/production-setup.md). Entering
secrets (`wrangler secret put --env production`) is its own, separate, owner-run step: each one triggers
Cloudflare's own redeploy of whatever code is ALREADY live, never a rebuild -- see docs/production-setup.md
section 9.2 for the safe order (deploy the verified code with this script FIRST, only then enter secrets,
then -ReadBackOnly once more to confirm the build id is still this one). Works in Windows PowerShell 5.1
and PowerShell 7.
#>
param(
  [string]$Build = '',
  [switch]$Deploy,
  [string]$AuthorizeDeploy = '',
  [switch]$ReadBackOnly,
  [string]$ServedBuild = '',
  [switch]$Rollback,
  [string]$RollbackTarget = '',
  [int]$DryRunTimeoutSec = 300,
  [int]$DeployTimeoutSec = 600,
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
$inventory = Join-Path $PSScriptRoot 'site-inventory.js'

function Say([string]$m) { Write-Host $m }
function Stop-With([int]$c, [string]$m) { $script:code = $c; Say $m; throw 'D2RC-STOP' }
function Stop-Pre([string]$m) { Stop-With 10 ("PRE-DEPLOYMENT FAILURE: nothing was deployed. " + $m) }

# ---- the same small, logic-free process helpers as deploy-staging.ps1 (duplicated, not shared, so that
# already-accepted script is never touched by this one) ----
function Quote-Arg([string]$a) {
  if ($a -ne '' -and $a -notmatch '[\s"]') { return $a }
  return '"' + ($a -replace '(\\*)"', '$1$1\"' -replace '(\\+)$', '$1$1') + '"'
}
function Invoke-Bounded([string]$File, [string[]]$ArgList, [string]$WorkDir, [int]$TimeoutSec, [switch]$Wrangler) {
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $File
  $psi.Arguments = (($ArgList | ForEach-Object { Quote-Arg $_ }) -join ' ')
  $psi.WorkingDirectory = $WorkDir
  $psi.UseShellExecute = $false
  $psi.RedirectStandardOutput = $true
  $psi.RedirectStandardError = $true
  $psi.CreateNoWindow = $true
  if ($Wrangler) { $psi.EnvironmentVariables['WRANGLER_SEND_METRICS'] = 'false' }
  $p = [System.Diagnostics.Process]::Start($psi)
  $so = $p.StandardOutput.ReadToEndAsync()
  $se = $p.StandardError.ReadToEndAsync()
  $timed = $false
  if (-not $p.WaitForExit($TimeoutSec * 1000)) {
    $timed = $true
    try { $p.Kill() } catch { }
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
function Invoke-Guard([string[]]$GuardArgs) {
  $r = Invoke-Bounded $node (@($guard) + $GuardArgs) $root 120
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

# ---- production-only: gatewayReads/key-free check (PR #160's checkNoBrowserKey), no DPAPI key lookup ----
function Test-KeyFree {
  $siteCfg = Join-Path $app '.site/config.js'
  if (-not (Test-Path -LiteralPath $siteCfg)) { return 'worker/app/.site/config.js is missing. Build it first with build-production-site.ps1 -Build <id>.' }
  $r = Invoke-Bounded $node @('-e', "const { checkNoBrowserKey } = require(process.argv[1]); const f = checkNoBrowserKey(process.argv[2]); if (f.length) { console.log(JSON.stringify(f)); process.exit(1); }", $inventory, (Join-Path $app '.site')) $app 60
  if ($r.ExitCode -ne 0) { return 'checkNoBrowserKey found: ' + (($r.Out + ' ' + $r.Err).Trim()) }
  return ''
}
# ---- production-only: WRITES_ENABLED preflight, re-checked here even though the build step already did ----
function Test-WritesDisabled {
  $toml = Get-Content -Raw -LiteralPath (Join-Path $app 'wrangler.toml')
  $m = [regex]::Match($toml, '\[env\.production\]([\s\S]*?)(?=\n\[env\.(?!production\.)[a-zA-Z0-9_-]+|\z)')
  if (-not $m.Success) { return 'no [env.production] section found in wrangler.toml.' }
  $wm = [regex]::Match($m.Groups[1].Value, 'WRITES_ENABLED\s*=\s*"([^"]*)"')
  if (-not $wm.Success -or $wm.Groups[1].Value -ne 'false') { return '[env.production.vars].WRITES_ENABLED is not the literal string "false".' }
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
# ---- -Rollback's own identification: a deployment COUNT, or a bare version TAG by itself, never
# qualifies a rollback target -- neither proves the candidate was itself a VERIFIED deployment (Cloudflare
# records a tag for any tagged `wrangler deploy`, this wrapper's own or a raw manual one alike). This
# function never auto-selects anything. It only ever does one of three things:
#   1. No -RollbackTarget given: refuse, and list every deployment's own version id + tag + time (read-
#      only, no new tracking -- the same deploy-guard.js version/deployment reads this wrapper already
#      makes elsewhere) so the OWNER can recognize, from their OWN record of what they deployed and
#      verified, which one (if any) is safe -- never the script's own guess.
#   2. -RollbackTarget given but no deployment anywhere in the list carries that exact tag: refuse --
#      the owner named something that was never tagged into this environment at all.
#   3. -RollbackTarget given and it matches a tag that is NOT the current deployment's own: identified.
#      This still does not prove Cloudflare-side that the match was a verified deploy (nothing server-side
#      records that) -- it is the owner's own explicit claim, exactly as load-bearing as -AuthorizeDeploy
#      already is for a real deploy, never inferred from count or tag alone by this script.
function Get-RollbackCandidate([string]$Wrangler, [string]$RollbackTarget) {
  $r = Invoke-Bounded $node @($Wrangler, 'deployments', 'list', '--env', 'production', '--json') $app $ReadTimeoutSec -Wrangler
  if ($r.TimedOut -or $r.ExitCode -ne 0) { return [pscustomobject]@{ Ok = $false; Unknown = $true; Reason = 'the deployment list could not be read (' + $(if ($r.TimedOut) { 'timed out' } else { 'wrangler exited ' + $r.ExitCode }) + ')' } }
  $listFile = Join-Path ([IO.Path]::GetTempPath()) ('d2rc-prod-rb-list-' + [guid]::NewGuid().ToString('N') + '.json')
  [IO.File]::WriteAllText($listFile, $r.Out, (New-Object System.Text.UTF8Encoding($false)))
  try { $list = $r.Out | ConvertFrom-Json } catch { Remove-Item -LiteralPath $listFile -ErrorAction SilentlyContinue; return [pscustomobject]@{ Ok = $false; Unknown = $true; Reason = 'the deployment list answer was not valid JSON' } }
  $rows = @($list)
  if ($rows.Count -lt 2) { Remove-Item -LiteralPath $listFile -ErrorAction SilentlyContinue; return [pscustomobject]@{ Ok = $false; Unknown = $false; Reason = 'only ' + $rows.Count + ' deployment(s) exist for env production -- there is no distinct previous version to even consider, only the current (or the only-ever) one' } }
  $cur = Invoke-Guard @('deployment', '--file', $listFile)
  if (-not $cur.Ok) { Remove-Item -LiteralPath $listFile -ErrorAction SilentlyContinue; return [pscustomobject]@{ Ok = $false; Unknown = $true; Reason = 'the current deployment could not be identified (' + $cur.Message + ')' } }
  # tags live on the VERSION, never on the deployment entry itself -- read each candidate's own version
  $candidates = @()
  foreach ($d in $rows) {
    $vids = @($d.versions | ForEach-Object { $_.version_id }) | Where-Object { $_ } | Select-Object -Unique
    foreach ($vid in $vids) {
      if ($vid -eq $cur.Json.versionId) { continue }   # never offer the current deployment as its own rollback target
      $vr = Invoke-Bounded $node @($Wrangler, 'versions', 'view', $vid, '--env', 'production', '--json') $app $ReadTimeoutSec -Wrangler
      if ($vr.TimedOut -or $vr.ExitCode -ne 0) { continue }
      $vFile = Join-Path ([IO.Path]::GetTempPath()) ('d2rc-prod-rb-ver-' + [guid]::NewGuid().ToString('N') + '.json')
      [IO.File]::WriteAllText($vFile, $vr.Out, (New-Object System.Text.UTF8Encoding($false)))
      try { $vJson = $vr.Out | ConvertFrom-Json } catch { $vJson = $null }
      $tag = if ($vJson -and $vJson.annotations -and $vJson.annotations.'workers/tag') { [string]$vJson.annotations.'workers/tag' } else { '(no tag)' }
      $candidates += [pscustomobject]@{ VersionId = $vid; Tag = $tag; VFile = $vFile }
    }
  }
  Remove-Item -LiteralPath $listFile -ErrorAction SilentlyContinue
  if (-not $RollbackTarget) {
    foreach ($c in $candidates) { Remove-Item -LiteralPath $c.VFile -ErrorAction SilentlyContinue }
    return [pscustomobject]@{ Ok = $false; Unknown = $false; NoTargetNamed = $true; Current = $cur.Json.versionId; Candidates = $candidates }
  }
  $match = $candidates | Where-Object { $_.Tag -eq $RollbackTarget } | Select-Object -First 1
  foreach ($c in $candidates) { if ($c -ne $match) { Remove-Item -LiteralPath $c.VFile -ErrorAction SilentlyContinue } }
  if (-not $match) { return [pscustomobject]@{ Ok = $false; Unknown = $false; Reason = 'no deployment carries build tag "' + $RollbackTarget + '" anywhere in the env production history -- check the value, or the Cloudflare dashboard, yourself' } }
  $rv = Invoke-Guard @('version', '--file', $match.VFile, '--id', $match.VersionId, '--build', $RollbackTarget)
  Remove-Item -LiteralPath $match.VFile -ErrorAction SilentlyContinue
  if (-not $rv.Ok) { return [pscustomobject]@{ Ok = $false; Unknown = $false; Reason = 'version ' + $match.VersionId + ' did not pass the tag check (' + $rv.Message + ')' } }
  return [pscustomobject]@{ Ok = $true; VersionId = $match.VersionId; Tag = $RollbackTarget; Current = $cur.Json.versionId }
}
# ---- post-deploy, credential-free: is whole-site Access (and /admin's MFA challenge) actually enforced?
# Reuses verify-production-access.js (PR #160) against this build's own APP_ORIGIN, read straight out of
# wrangler.toml -- no secret needed, since Access is an edge policy, independent of anything the Worker's
# own secrets configure. A failure here is NOT survivable by "WRITES_ENABLED is false" -- that only stops
# in-game writes, never read exposure, never the admin surface. ----
function Test-AccessProtected {
  $toml = Get-Content -Raw -LiteralPath (Join-Path $app 'wrangler.toml')
  $m = [regex]::Match($toml, '\[env\.production\]([\s\S]*?)(?=\n\[env\.(?!production\.)[a-zA-Z0-9_-]+|\z)')
  if (-not $m.Success) { return [pscustomobject]@{ Ok = $false; Reason = 'no [env.production] section found in wrangler.toml.' } }
  $om = [regex]::Match($m.Groups[1].Value, 'APP_ORIGIN\s*=\s*"([^"]*)"')
  if (-not $om.Success -or -not $om.Groups[1].Value) { return [pscustomobject]@{ Ok = $false; Reason = '[env.production.vars].APP_ORIGIN is missing, so there is nothing to check Access against.' } }
  $host_ = $om.Groups[1].Value -replace '^https?://', '' -replace '/$', ''
  $accessCheck = Join-Path $PSScriptRoot 'verify-production-access.js'
  $r = Invoke-Bounded $node @($accessCheck, '--host', $host_) $app $ReadTimeoutSec
  return [pscustomobject]@{ Ok = ($r.ExitCode -eq 0 -and -not $r.TimedOut); Reason = (($r.Out + ' ' + $r.Err).Trim()); Host = $host_ }
}

$tmp = Join-Path ([IO.Path]::GetTempPath()) ('d2rc-prod-deploy-' + [guid]::NewGuid().ToString('N'))
try {
  $node = (Get-Command node -ErrorAction SilentlyContinue).Source
  if (-not $node) { Stop-Pre 'node is not on PATH.' }

  if ($Rollback) {
    # ---- fail-closed rollback: a deployment count, or a bare version tag, never qualifies a target by
    # itself (Cloudflare records a tag for ANY tagged deploy, this wrapper's own or a raw manual one
    # alike -- it is not, on its own, evidence of a VERIFIED deployment). Without an explicitly named
    # -RollbackTarget, this refuses and shows the owner the raw candidates to judge from their own record
    # of what they deployed and verified -- it never recommends one on its own. ----
    Import-Module (Join-Path $PSScriptRoot 'secret-store.psm1') -Force
    $pin = Invoke-Guard @('pin', '--root', $root)
    if (-not $pin.Ok) { Stop-Pre $pin.Message }
    $wr = $pin.Json.bin
    $cand = Get-RollbackCandidate $wr $RollbackTarget
    if ($cand.Unknown) { Stop-With 10 ("ROLLBACK REFUSED: the current deployment state " + $cand.Reason + ". Check manually in the Cloudflare dashboard before doing anything by hand.") }
    if ($cand.NoTargetNamed) {
      Say ('current deployment: version ' + $cand.Current)
      Say ''
      Say 'ROLLBACK REFUSED: no -RollbackTarget was named. A deployment count or a bare version tag never'
      Say 'qualifies a target by itself -- this script cannot establish, from Cloudflare''s own data alone,'
      Say 'that any of the versions below was itself a VERIFIED deployment (a tag only proves SOME tagged'
      Say 'deploy happened, this wrapper''s own or a raw manual one alike). Candidates on record:'
      foreach ($c in $cand.Candidates) { Say ('  version ' + $c.VersionId + '  tag: ' + $c.Tag) }
      Say ''
      Say 'From your OWN record of what you deployed and verified (console output you kept, or the log in'
      Say 'docs/production-setup.md), identify which build tag above you have independently confirmed was a'
      Say 'verified deployment, then run:'
      Say ('  .\tools\deploy\deploy-production.ps1 -Rollback -RollbackTarget <that build tag>')
      Say 'If you cannot identify one with confidence, do not roll back to any of them -- fix forward with a'
      Say 'new, fully re-verified deploy instead, or disable the route/Worker entirely from the Cloudflare'
      Say 'dashboard if even the current state is too much exposure.'
      $script:code = 10
      throw 'D2RC-STOP'
    }
    if (-not $cand.Ok) { Stop-With 10 ("ROLLBACK REFUSED: " + $cand.Reason + ". The fail-closed action here is NOT a rollback -- fix forward with a new, fully re-verified deploy, or disable the route/Worker entirely from the Cloudflare dashboard if even the current state is too much exposure. Never invent a `"previous version`" to roll back to, and `"WRITES_ENABLED`" being `"false`" is no reason this is any less urgent -- it says nothing about read exposure.") }
    Say ('current deployment: version ' + $cand.Current)
    Say ('identified rollback target: version ' + $cand.VersionId + ', build tag "' + $cand.Tag + '" (named by you, not inferred by this script)')
    Say ''
    Say 'This script never runs a rollback itself. To roll back to the version identified above, run yourself:'
    Say '  cd worker/app'
    Say ('  ' + $wr + ' rollback --env production')
    Say ('Wrangler will ask you to confirm which version it is rolling back to -- confirm it names version ' + $cand.VersionId + ' (tag "' + $cand.Tag + '") specifically, the one you identified above, before accepting. Re-run this script with -ReadBackOnly afterward to record what is actually live.')
    $script:code = 0
    throw 'D2RC-STOP'
  }

  if (-not $Build) { $script:code = 2; Say 'Give -Build <build id> (or -Rollback).'; throw 'D2RC-STOP' }
  if ($Deploy -and $ReadBackOnly) { $script:code = 2; Say 'Use either -Deploy or -ReadBackOnly, not both.'; throw 'D2RC-STOP' }

  if ($Deploy) {
    $given = $AuthorizeDeploy
    if (-not $given -and (Test-Interactive)) { try { $given = Read-Host ("Type the build id " + $Build + " to authorize the real PRODUCTION deployment") } catch { $given = '' } }
    if ($given -cne $Build) { Stop-Pre 'a real deployment needs explicit authorization: pass -AuthorizeDeploy with the same build id as -Build (or type it when asked).' }
  }

  Import-Module (Join-Path $PSScriptRoot 'secret-store.psm1') -Force
  if (Test-SyncedDirectoryPath $PSScriptRoot) { Stop-Pre 'this checkout is inside a synchronized directory (OneDrive or similar). Deploy from a non-synchronized path.' }

  $pin = Invoke-Guard @('pin', '--root', $root)
  if (-not $pin.Ok) { Stop-Pre $pin.Message }
  $wr = $pin.Json.bin
  Say ('wrangler: the repository-pinned version ' + $pin.Json.version + ' (never downloaded)')
  $ev = Invoke-Guard @('env')
  if (-not $ev.Ok) { Stop-Pre $ev.Message }

  $existing = Get-ExistingDeployments $wr
  if ($existing.Unknown) { Say ('NOTE: whether a production deployment already exists ' + $existing.Reason + '.') }
  elseif (-not $existing.Exists) { Say 'NOTE: this would be the FIRST production deployment. There is no previous version to roll back to if something goes wrong -- see docs/production-setup.md section 9.6.' }
  else { Say ('NOTE: ' + $existing.Reason + ' already for env production.') }

  $wd = Test-WritesDisabled
  if ($wd) { Stop-Pre ('WRITES_ENABLED preflight: ' + $wd + ' Refusing to deploy a production asset while this is not confirmed.') }

  New-Item -ItemType Directory -Path $tmp | Out-Null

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
      Say ('To deploy: .\tools\deploy\deploy-production.ps1 -Build ' + $Build + ' -Deploy -AuthorizeDeploy ' + $Build)
      $script:code = 0
    } else {
      $wd2 = Test-WritesDisabled
      if ($wd2) { Stop-Pre ('WRITES_ENABLED preflight, before the upload: ' + $wd2) }
      $ev2 = Invoke-Guard @('env')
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

      $real = Join-Path $tmp 'real'
      $since = [DateTime]::UtcNow.ToString('o')
      $script:phase = 'deploying'
      $script:deployRuns++
      Say 'deploying to PRODUCTION now (one attempt, never retried)'
      $r = Invoke-Bounded $node (@($wr) + $upArgs + @('--outdir', $real)) $app $DeployTimeoutSec -Wrangler
      Show-Output $r
      if ($r.TimedOut -or $r.ExitCode -ne 0) {
        $why = if ($r.TimedOut) { 'it did not finish within ' + $DeployTimeoutSec + ' seconds and was stopped' } else { 'wrangler exited with code ' + $r.ExitCode }
        Stop-With 30 ("UNKNOWN OUTCOME: " + $why + ". The upload may or may not have happened. It was NOT retried and must not be retried blindly.`nCheck the real state with: .\tools\deploy\deploy-production.ps1 -Build " + $Build + " -ReadBackOnly")
      }
      $script:phase = 'post'
      Say 'wrangler reports the deployment finished. Verifying what was really uploaded...'
      $hand = $(if (-not $existing.Exists -and -not $existing.Unknown) { "`nThis was the FIRST production deployment -- there is no previous version to roll back to. See docs/production-setup.md section 9.6 (disable/pause, fix forward, never invent a rollback target)." } else { "`nDecide on a redeploy or run `".\tools\deploy\deploy-production.ps1 -Rollback`" by hand; this wrapper does neither on its own." })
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
    $rb = Invoke-Bounded $node @($wr, 'deployments', 'list', '--env', $Target, '--json') $app $ReadTimeoutSec -Wrangler
    $rbFile = Join-Path $tmp 'deployments.json'
    if ($rb.TimedOut -or $rb.ExitCode -ne 0) { Show-Output $rb; Stop-With 20 ("POST-DEPLOYMENT VERIFICATION FAILED: wrangler could not read the deployments back. " + $(if ($Deploy) { 'THE DEPLOYMENT HAPPENED.' } else { '' })) }
    [IO.File]::WriteAllText($rbFile, $rb.Out, (New-Object System.Text.UTF8Encoding($false)))
    $depArgs = @('deployment', '--file', $rbFile)
    if ($Deploy) { $depArgs += @('--since', $since) }
    $dv = Invoke-Guard $depArgs
    if (-not $dv.Ok) { Stop-With 20 ("POST-DEPLOYMENT VERIFICATION FAILED: " + $dv.Message + $(if ($Deploy) { "`nTHE DEPLOYMENT HAPPENED." } else { '' })) }
    $versionId = [string]$dv.Json.versionId
    $vr = Invoke-Bounded $node @($wr, 'versions', 'view', $versionId, '--env', $Target, '--json') $app $ReadTimeoutSec -Wrangler
    $vrFile = Join-Path $tmp 'version.json'
    if ($vr.TimedOut -or $vr.ExitCode -ne 0) { Show-Output $vr; Stop-With 20 ("POST-DEPLOYMENT VERIFICATION FAILED: wrangler could not read the deployed version back. " + $(if ($Deploy) { 'THE DEPLOYMENT HAPPENED. ' } else { '' }) + 'Check the Workers dashboard.') }
    [IO.File]::WriteAllText($vrFile, $vr.Out, (New-Object System.Text.UTF8Encoding($false)))
    $verArgs = @('version', '--file', $vrFile, '--id', $versionId, '--build', $Build, '--deployment', [string]$dv.Json.createdOn)
    if ($Deploy) { $verArgs += @('--since', $since) }
    $rv = Invoke-Guard $verArgs
    if (-not $rv.Ok) { Stop-With 20 ("POST-DEPLOYMENT VERIFICATION FAILED: " + $rv.Message + $(if ($Deploy) { "`nTHE DEPLOYMENT HAPPENED." } else { '' })) }
    Say 'wrangler read-back confirms this exact build is the one deployed'

    # ---- Access protection: credential-free, no secret needed (Access is an edge policy). A failure here
    # is NOT survivable by "WRITES_ENABLED is false" -- that stops in-game writes only, never read
    # exposure or the admin surface, so a failure here is reported as its own, more severe outcome, never
    # folded into "the deploy still succeeded". ----
    $ac = Test-AccessProtected
    if (-not $ac.Ok) { Stop-With 22 ("ACCESS PROTECTION NOT CONFIRMED. THE DEPLOYMENT HAPPENED, AND IT MAY BE REACHABLE WITHOUT AUTHENTICATION.`nDISABLE EXPOSURE NOW -- remove the Worker's route or pause it from the Cloudflare dashboard before doing anything else. WRITES_ENABLED being `"false`" does not make an unprotected Worker safe: it stops in-game writes only, never read exposure or the admin surface.`nDetails: " + $ac.Reason) }
    Say 'Access protection confirmed: whole-site Access blocks every unauthenticated path, /admin shows its MFA challenge'

    # ---- served build, via the admin console -- skipped on the FIRST deployment (the admin console is
    # not reliably reachable before Access secrets are entered, since worker/app/src/access.js validates
    # the Access JWT using ACCESS_TEAM_DOMAIN/ACCESS_AUD; asking for it here would be a deadlock, not a
    # check). On any later deployment, secrets already exist from before and this check still runs. ----
    $firstDeployment = $Deploy -and -not $existing.Exists -and -not $existing.Unknown
    if ($firstDeployment) {
      $script:code = 0
      Say ''
      Say 'RESULT: DEPLOYED, WRANGLER-VERIFIED, ACCESS-PROTECTED. SERVED-BUILD CONFIRMATION DEFERRED.'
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
    } else {
      $served = $ServedBuild
      if (-not $served -and (Test-Interactive)) { try { $served = Read-Host 'Open the production admin console, read its Build value and type it here (Enter to skip)' } catch { $served = '' } }
      # Acceptance (served-build confirmation) failing on what is still, at this point, the only
      # deployment ever made is more severe than the same failure later: there is no other known-good
      # state at all to fall back to. Fail closed and say so plainly, rather than the generic message a
      # later deployment's own equivalent failure would get.
      $onlyDeployment = -not $existing.Unknown -and $existing.Exists -and $existing.Count -le 1
      $firstAcceptanceHint = if ($onlyDeployment) { "`nThis is still the only production deployment ever made -- there is no other known-good state to fall back to. DISABLE EXPOSURE NOW (remove the Worker's route, or pause it, from the Cloudflare dashboard) rather than leaving unconfirmed code live and reachable." } else { '' }
      if ($served -and $served -cne $Build) { Stop-With 20 ("POST-DEPLOYMENT VERIFICATION FAILED: the admin console shows build ""$served"", not ""$Build"". " + $(if ($Deploy) { 'THE DEPLOYMENT HAPPENED.' } else { '' }) + $firstAcceptanceHint) }
      if (-not $served) { Stop-With 21 ("DEPLOYED AND READ BACK, SERVED BUILD NOT CONFIRMED.`nWrangler shows the right deployment, but nobody confirmed the build id the Worker actually serves. Read it in the production admin console, then run:`n  .\tools\deploy\deploy-production.ps1 -Build $Build -ReadBackOnly -ServedBuild <the value shown>" + $firstAcceptanceHint) }
      Say 'served build id confirmed by you'
      $script:code = 0
      Say ''
      Say ('RESULT: ' + $(if ($Deploy) { 'DEPLOYED AND VERIFIED.' } else { 'READ BACK AND VERIFIED.' }))
      if ($Deploy) {
        Say ''
        Say 'NEXT, under your own explicit authorization: enter the Cloudflare secrets now (docs/production-'
        Say 'setup.md section 9.2), in order. Each `wrangler secret put ... --env production` redeploys this'
        Say 'SAME verified code with the new secret -- it does not rebuild or accept different code. Do not'
        Say 'deploy anything else until all ten secrets are entered.'
      }
    }
  }
} catch {
  if ($_.Exception.Message -ne 'D2RC-STOP') {
    Say ('UNEXPECTED ERROR: ' + $_.Exception.Message)
    if ($script:phase -eq 'deploying') { $script:code = 30; Say 'UNKNOWN OUTCOME: the error happened while the real upload was in flight. It was NOT retried.' }
    elseif ($script:phase -eq 'post') { $script:code = 20; Say 'POST-DEPLOYMENT VERIFICATION FAILED after the deployment happened.' }
    else { $script:code = 10; Say 'PRE-DEPLOYMENT FAILURE: nothing was deployed.' }
  }
} finally {
  if (Test-Path -LiteralPath $tmp) {
    try { Remove-Item -Recurse -Force -LiteralPath $tmp -ErrorAction Stop }
    catch { Say ('WARNING: cleanup of the temporary directory failed: ' + $_.Exception.Message); $script:cleanupFailed = $true }
    if (Test-Path -LiteralPath $tmp) { Say ('WARNING: the temporary directory still exists, remove it by hand: ' + $tmp); $script:cleanupFailed = $true }
  }
}
if ($script:cleanupFailed) { Say 'CLEANUP FAILED: see the warning above. This does not change the result above.' }
Say ('exit code ' + $script:code)
exit $script:code
