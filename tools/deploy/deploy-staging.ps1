<#
05M M16: owner-run STAGING Worker deployment wrapper. It verifies everything it can before anything is uploaded, and
by default it deploys nothing.

  .\tools\deploy\deploy-staging.ps1 -Build <build id>                          verification only (the default)
  .\tools\deploy\deploy-staging.ps1 -Build <build id> -Deploy -AuthorizeDeploy <build id> -Authorization <id>
  .\tools\deploy\deploy-staging.ps1 -Build <build id> -ReadBackOnly [-ServedBuild <id>]
  .\tools\deploy\deploy-staging.ps1 -Reconcile [-Authorization <id>]           settle an attempt whose outcome was unknown; sends nothing
  .\tools\deploy\deploy-staging.ps1 -Rollback [-RollbackVersion <version id>]  only shows the command to go back, never runs it

What it does, in order (any failure before the real upload is a PRE-DEPLOYMENT failure, exit 10, nothing deployed):
  1. refuses a synchronized checkout, a missing or wrong wrangler (only the version pinned in worker/app, never a
     download), stray .env / .dev.vars files in worker/app, and any target but staging;
  2. reuses verify-deploy.js's own checks and argument list (clean tree, build id, HEAD match, no production, --strict,
     --tag, --define D2CC_BUILD);
  3. checks the already built .site: the STAGING key fingerprint (never printed) and the release inventory;
  4. fingerprints every deployment input (HEAD, worker/app sources, the generated site, the pinned tool);
  5. runs the pinned wrangler with --dry-run --outdir and verifies the compiled Worker bundle holds the build id;
  6. stops here unless -Deploy -AuthorizeDeploy <the same build id> was given.
With -Deploy, immediately before the upload it repeats the checks and a fresh compile, and refuses if any input or the
compiled Worker changed. The real deploy then sends the already verified compiled file (wrangler deploy <file>
--no-bundle --config wrangler.toml, the same arguments as the last dry run) so nothing is rebuilt between verification and
upload. It runs ONCE, is never retried, and afterwards the staged file and the uploaded bundle are compared again.
Only one run per environment at a time; it needs the owner's one-time authorization, stops when another version is live than the
owner expects or when the build is live already, and an attempt with an unknown outcome blocks the next one until -Reconcile has
settled it (deploy-state.js, deploy-lock.psm1; docs/production-setup.md section 9.9). -Rollback gives no command while such an attempt is
open, while an upload runs or when that cannot be told; no switch changes that.

Exit codes: 0 done and confirmed (or verification only passed) | 2 usage | 10 pre-deployment failure, nothing deployed |
20 DEPLOYED, but a post-deployment check failed | 21 deployed and Wrangler's read-back agrees, but the served build id was
not confirmed by you | 30 UNKNOWN OUTCOME of the deploy, or an attempt that is
still open: do not retry, look with -ReadBackOnly, settle with -Reconcile.

Wrangler is run with its own saved login. No Cloudflare credential is read, passed or printed here. Wrangler is never
run in GitHub CI. This wrapper cannot stop an operator who runs wrangler by hand outside it; that bypass is documented
in docs/staging-setup.md. Cloudflare Access, WRITES_ENABLED (05M Phase 1, "true" on staging only, limited to
the four operations actions.js PHASE1_OPS allowlists -- see docs/cloud-write-phase1.md) and pending migrations
stay manual checks.
Works in Windows PowerShell 5.1 and PowerShell 7.
#>
param(
  [string]$Build = '',
  [string]$Target = 'staging',
  [switch]$Deploy,
  [string]$AuthorizeDeploy = '',
  [string]$Authorization = '',
  [switch]$Reconcile,
  [switch]$ReadBackOnly,
  [switch]$Rollback,
  [string]$RollbackVersion = '',
  [string[]]$AcceptMissing = @(),
  [string]$ServedBuild = '',
  [int]$DryRunTimeoutSec = 300,
  [ValidateRange(1, 1800)][int]$DeployTimeoutSec = 600,
  [int]$ReadTimeoutSec = 90
)
$ErrorActionPreference = 'Stop'
$script:code = 10
$script:phase = 'pre'          # pre (nothing uploaded) | deploying (the one real upload is in flight) | post
$script:cleanupFailed = $false
$script:deployRuns = 0         # the real deploy is started at most once per run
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

function Quote-Arg([string]$a) {
  if ($a -ne '' -and $a -notmatch '[\s"]') { return $a }
  return '"' + ($a -replace '(\\*)"', '$1$1\"' -replace '(\\+)$', '$1$1') + '"'
}
# Runs a program with a time limit; never through a shell. Output is captured, not streamed.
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
# ---- read only: the deployments, and the live version's tag. "None" only for the one answer that means: never deployed ----
$NeverDeployed = 'does not exist on your account[\s\S]*\[code:\s*10007\]'
function Iso($t) { if ($t -is [DateTime]) { return $t.ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ss.fffZ') } else { return [string]$t } }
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
  return [pscustomobject]@{ Error = ''; Args = (@('--file', $d.File) + $extra); Extra = $extra }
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

$folder = [guid]::NewGuid().ToString('N')
$tmp = Join-Path ([IO.Path]::GetTempPath()) ('d2rc-deploy-' + $folder)
try {
  if ($Reconcile -and ($Build -or $Deploy -or $ReadBackOnly)) { $script:code = 2; Say '-Reconcile stands alone (with -Authorization only when the owner settles it).'; throw 'D2RC-STOP' }
  if ($Authorization -and -not ($Deploy -or $Reconcile)) { $script:code = 2; Say '-Authorization belongs to -Deploy or -Reconcile.'; throw 'D2RC-STOP' }
  if ($Rollback -and ($Build -or $Deploy -or $ReadBackOnly -or $Reconcile)) { $script:code = 2; Say '-Rollback stands alone (with -RollbackVersion).'; throw 'D2RC-STOP' }
  if ($RollbackVersion -and -not $Rollback) { $script:code = 2; Say '-RollbackVersion belongs to -Rollback.'; throw 'D2RC-STOP' }
  if ($RollbackVersion -and $RollbackVersion -notmatch '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$') { $script:code = 2; Say 'That is not a Worker version id (8-4-4-4-12 hexadecimal characters).'; throw 'D2RC-STOP' }
  $AcceptMissing = (@($AcceptMissing | ForEach-Object { [string]$_ -split ',' } | ForEach-Object { $_.Trim() } | Where-Object { $_ }) -join ',')
  if ($AcceptMissing -and (-not $RollbackVersion -or [string]$AcceptMissing -cnotmatch '^[A-Z][A-Z0-9_]*(,[A-Z][A-Z0-9_]*)*$')) { $script:code = 2; Say '-AcceptMissing takes names only, separated by commas, and belongs to -Rollback with -RollbackVersion.'; throw 'D2RC-STOP' }
  if (-not $Build -and -not $Reconcile -and -not $Rollback) { $script:code = 2; Say 'Give -Build <build id> (or -Reconcile, -Rollback).'; throw 'D2RC-STOP' }
  if ($Deploy -and $ReadBackOnly) { $script:code = 2; Say 'Use either -Deploy or -ReadBackOnly, not both.'; throw 'D2RC-STOP' }
  if ($Target -ne 'staging') { Stop-Pre ('the target is "' + $Target + '". This wrapper only ever deploys staging; there is no production path here.') }
  $node = (Get-Command node -ErrorAction SilentlyContinue).Source
  if (-not $node) { Stop-Pre 'node is not on PATH.' }

  # Explicit authorization comes first, so a run that cannot deploy says so before doing any work.
  if ($Deploy) {
    $given = $AuthorizeDeploy
    if (-not $given -and (Test-Interactive)) { try { $given = Read-Host ("Type the build id " + $Build + " to authorize the real staging deployment") } catch { $given = '' } }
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

  if ($Rollback) {
    # ---- a preview: it reads, checks and prints. The command itself is never run here ----
    Open-Lock
    Assert-NothingOpen
    $d = Read-Deployments 'before'
    if ($d.None) { Stop-Pre 'nothing was ever deployed to staging, so there is nothing to go back to.' }
    if ($d.Error) { Stop-Pre ('what is live could not be read (' + $d.Error + ').') }
    $h = Invoke-Guard @('history', '--file', $d.File)
    if (-not $h.Ok) { Stop-Pre ('what is live could not be told: ' + $h.Message) }
    $earlier = @($h.Json.earlier | Where-Object { $_ })
    if (-not $RollbackVersion) {
      Say ('live in staging: version ' + $h.Json.live)
      foreach ($x in $earlier) { Say ('  was live before: version ' + $x) }
      Stop-Pre 'name the version you know was good: -Rollback -RollbackVersion <version id>. This script never picks one.'
    }
    $want = $RollbackVersion.ToLowerInvariant()
    if ($want -eq $h.Json.live) { Stop-Pre ('version ' + $want + ' IS the live version already.') }
    if ($earlier -notcontains $want) { Stop-Pre ('version ' + $want + ' was not live in staging in the deployments that are still listed.') }
    $files = @()
    foreach ($x in @($want, [string]$h.Json.live)) {
      $v = Read-VersionRaw $x
      if ($v.TimedOut -or $v.ExitCode -ne 0) { Stop-Pre ('version ' + $x + ' could not be read.') }
      $f = Join-Path $tmp ('version-' + $x + '.json'); [IO.File]::WriteAllText($f, $v.Out, (New-Object System.Text.UTF8Encoding($false))); $files += $f
    }
    $sv = Invoke-Guard (@('staging-version', '--file', $files[0], '--id', $want, '--live-file', $files[1], '--live-id', [string]$h.Json.live) + $(if ($AcceptMissing) { @('--accept-missing', [string]$AcceptMissing) } else { @() }))
    if (-not $sv.Ok) { Stop-Pre $sv.Message }
    Assert-NothingOpen
    Say ('live in staging: version ' + $h.Json.live)
    Say ('to go back to: version ' + $want + ', build tag "' + $(if ($sv.Json.tag) { $sv.Json.tag } else { 'none' }) + '" (named by you, not chosen by this script)')
    Say 'checked: it was live here before, uses the same database and address, and holds what the live version has'
    $acc = @($sv.Json.accepted | Where-Object { $_ }); if ($acc.Count) { Say ('  EXCEPT, accepted by you: ' + ($acc -join ', ')) }
    if ($sv.Json.writes -ne $sv.Json.liveWrites) { Say ('NOTE: in-game writes differ: "' + $sv.Json.writes + '" there, "' + $sv.Json.liveWrites + '" in the live version.') }
    Say 'The database is NOT rolled back. If the release you are leaving applied a migration, stop and read docs/production-setup.md section 9.7.'
    Say 'This check is true only now. Run the command at once, or start this again: it does not see a deployment that begins later.'
    Say 'A rollback needs its own approval. This script never runs it. The command:'
    Say ('  cd "' + $app + '"')
    Say ('  node "' + $wr + '" rollback ' + $want + ' --env staging')
    Say 'Afterwards look at what is really live: .\tools\deploy\deploy-staging.ps1 -Build <its build tag> -ReadBackOnly'
    Say ''
    Say 'RESULT: PREVIEW ONLY. NOTHING WAS CHANGED.'
    $script:code = 0
    throw 'D2RC-STOP'
  }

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
    if ($rc.Json.state -eq 'deployed') { Say ('Now finish the checks: .\tools\deploy\deploy-staging.ps1 -Build ' + $rc.Json.build + ' -ReadBackOnly -ServedBuild <the value the admin console shows>') }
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
    $bind = @('--env', $Target, '--id', $Authorization, '--build', $Build, '--commit', $commit)
    $au = Invoke-State (@('check') + $bind)
    if (-not $au.Ok) { Stop-Pre $au.Message }
    $lv = Read-LiveArgs 'first'
    if ($lv.Error) { Stop-Pre ('what is live could not be read (' + $lv.Error + '), so there would be no known version to go back to.') }
    $lk = Invoke-State (@('live') + $bind + $lv.Args)
    if (-not $lk.Ok) { Stop-Pre $lk.Message }
    Say ('authorized: one deployment of ' + $Build + ', valid until ' + (Iso $au.Json.expiresAt) + '; the live version is the expected one (' + $au.Json.expectLive + ')')
  }

  if ($ReadBackOnly) {
    Show-OpenAttempt
    $idc = Invoke-Guard @('id', '--build', $Build)
    if (-not $idc.Ok) { Stop-Pre $idc.Message }
  } else {
    # 2. verify-deploy.js's own validation and argument list (clean tree, id, HEAD, production refused)
    $pl = Invoke-Guard @('plan', '--root', $root, '--build', $Build, '--env', $Target)
    if (-not $pl.Ok) { Stop-Pre $pl.Message }
    $baseArgs = @($pl.Json.args)
    # 3. the already built site: staging key only, release inventory
    $kc = Invoke-Guard @('key', '--root', $root)
    if (-not $kc.Ok) { Stop-Pre $kc.Message }
    Say 'key check: .site/config.js holds the staging key'
    $inv = Invoke-Bounded $node @($inventory, (Join-Path $app '.site'), $Build, '--worker') $app 120
    if ($inv.ExitCode -ne 0) { Show-Output $inv; Stop-Pre 'the release inventory check of worker/app/.site failed. Rebuild it with build-staging-site.ps1 -Build <id>.' }
    Say 'release inventory: clean'
    # 4. every deployment input
    $d1 = Invoke-Guard @('digest', '--root', $root)
    if (-not $d1.Ok) { Stop-Pre $d1.Message }
    Say ('inputs fingerprinted (' + $d1.Json.siteFiles + ' site files)')
    # 5. compile once with a dry run of the pinned wrangler and check the compiled Worker
    $dry1 = Join-Path $tmp 'dry1'
    $r = Invoke-Bounded $node (@($wr) + $baseArgs + @('--dry-run', '--outdir', $dry1)) $app $DryRunTimeoutSec -Wrangler
    if ($r.TimedOut -or $r.ExitCode -ne 0) { Show-Output $r; Stop-Pre ('the wrangler dry run ' + $(if ($r.TimedOut) { 'timed out' } else { 'failed' }) + '.') }
    $f = Test-Bundle $dry1
    if ($f) { Stop-Pre ('the compiled Worker bundle is wrong: ' + $f) }
    $b1 = Invoke-Guard @('bundle', '--dir', $dry1)
    if (-not $b1.Ok) { Stop-Pre $b1.Message }
    Say ('dry run: the compiled bundle holds D2CC_BUILD=' + $Build)
    # 6. stage that exact compiled file as the thing to upload. The real deploy sends THIS file with --no-bundle, so
    #    nothing is rebuilt between what was verified and what is uploaded. Checked in the pinned wrangler 4.171.0:
    #    --no-bundle reads the file at the given path as the Worker (and also uploads any other module beside it, so
    #    the folder must hold index.js and nothing else); --config keeps the staging bindings, vars and assets.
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
      Say ('To deploy: .\tools\deploy\deploy-staging.ps1 -Build ' + $Build + ' -Deploy -AuthorizeDeploy ' + $Build + ' -Authorization <id>')
      $script:code = 0
    } else {
      # Last look before the upload: same checks, a fresh compile (it must come out identical), and the exact upload
      # command dry run once more against the staged file.
      $ev2 = Invoke-Guard @('env', '--root', $root)
      if (-not $ev2.Ok) { Stop-Pre ('before the upload: ' + $ev2.Message) }
      $pl2 = Invoke-Guard @('plan', '--root', $root, '--build', $Build, '--env', $Target)
      if (-not $pl2.Ok) { Stop-Pre ('before the upload: ' + $pl2.Message) }
      if ((($pl2.Json.args) -join ' ') -ne ($baseArgs -join ' ')) { Stop-Pre 'the deploy arguments changed after verification.' }
      $kc2 = Invoke-Guard @('key', '--root', $root)
      if (-not $kc2.Ok) { Stop-Pre ('before the upload: ' + $kc2.Message) }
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

      # ---- the one real upload: the staged, verified file, no rebuild ----
      $real = Join-Path $tmp 'real'
      $since = [DateTime]::UtcNow.ToString('o')
      $script:deployRuns++
      Say 'deploying to STAGING now (one attempt, never retried)'
      $r = Invoke-Bounded $node (@($wr) + $upArgs + @('--outdir', $real)) $app $DeployTimeoutSec -Wrangler -Report $bg.Json.report
      $en = Invoke-State (@('ended', '--env', $Target, '--id', $Authorization) + $(if ($r.TimedOut) { @('--how', 'timeout') } else { @('--how', 'exit', '--code', [string]$r.ExitCode) }))
      if (-not $en.Ok) { Say ('WARNING: the attempt record could not be updated (' + $en.Message + '). It stays open.') }
      Show-Output $r
      if ($r.TimedOut -or $r.ExitCode -ne 0) {
        $why = if ($r.TimedOut) { 'it did not finish within ' + $DeployTimeoutSec + ' seconds and was stopped' } else { 'wrangler exited with code ' + $r.ExitCode }
        Stop-With 30 ("UNKNOWN OUTCOME: " + $why + ". The upload may or may not have happened. It was NOT retried and must not be retried blindly. The attempt stays open and blocks every other deployment to staging.`nLook at the real state with: .\tools\deploy\deploy-staging.ps1 -Build " + $Build + " -ReadBackOnly`nSettle it, a few minutes later, with: .\tools\deploy\deploy-staging.ps1 -Reconcile")
      }
      $script:phase = 'post'
      Say 'wrangler reports the deployment finished. Verifying what was really uploaded...'
      # whose deployment is live? Recorded before anything else is looked at, so a later finding leaves no open attempt behind
      $rb = Read-Deployments 'after'
      $own = if ($rb.File) { Invoke-State @('confirm', '--env', $Target, '--id', $Authorization, '--file', $rb.File) } else { $null }
      if ($own -and $own.Ok) { Say ('this run made version ' + $own.Json.versionId + ', and it is live') }
      $hand = "`nDecide by hand: a rollback, or a fix as a new build. The same build is refused as already live."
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
    # ---- authenticated read-back, under wrangler's own login ----
    $script:phase = 'post'
    if (-not $Deploy) { $rb = Read-Deployments 'history' }
    $rbFile = $rb.File
    if (-not $rbFile) { Show-Output $rb.Raw; Stop-With 20 ("POST-DEPLOYMENT VERIFICATION FAILED: wrangler could not read the deployments back. " + $(if ($Deploy) { 'THE DEPLOYMENT HAPPENED.' } else { '' })) }
    $depArgs = @('deployment', '--file', $rbFile)
    if ($Deploy) { $depArgs += @('--since', $since) }
    $dv = Invoke-Guard $depArgs
    if (-not $dv.Ok) { Stop-With 20 ("POST-DEPLOYMENT VERIFICATION FAILED: " + $dv.Message + $(if ($Deploy) { "`nTHE DEPLOYMENT HAPPENED." } else { '' })) }
    if ($Deploy -and -not $own.Ok) { Stop-With 20 ("POST-DEPLOYMENT VERIFICATION FAILED: " + $own.Message + "`nTHE DEPLOYMENT HAPPENED. Settle it, a few minutes later, with -Reconcile.") }
    $versionId = [string]$dv.Json.versionId
    # the tag is on the Worker version, never on the deployment: read that exact version, bounded, once
    $vr = Read-VersionRaw $versionId
    $vrFile = Join-Path $tmp 'version.json'
    if ($vr.TimedOut -or $vr.ExitCode -ne 0) { Show-Output $vr; Stop-With 20 ("POST-DEPLOYMENT VERIFICATION FAILED: wrangler could not read the deployed version back. " + $(if ($Deploy) { 'THE DEPLOYMENT HAPPENED. ' } else { '' }) + 'Check the Workers dashboard.') }
    [IO.File]::WriteAllText($vrFile, $vr.Out, (New-Object System.Text.UTF8Encoding($false)))
    $verArgs = @('version', '--file', $vrFile, '--id', $versionId, '--build', $Build, '--deployment', [string]$dv.Json.createdOn)
    if ($Deploy) { $verArgs += @('--since', $since) }
    $rv = Invoke-Guard $verArgs
    if (-not $rv.Ok) { Stop-With 20 ("POST-DEPLOYMENT VERIFICATION FAILED: " + $rv.Message + $(if ($Deploy) { "`nTHE DEPLOYMENT HAPPENED." } else { '' })) }
    # ---- the served build id: only you can read it, through the admin console's own sign in, Access and passkey ----
    Exit-DeployLock   # the automatic part is over: a question to the owner has no time limit
    $served = $ServedBuild
    if (-not $served -and (Test-Interactive)) { try { $served = Read-Host 'Open the staging admin console, read its Build value and type it here (Enter to skip)' } catch { $served = '' } }
    if ($served) { Save-Served $versionId $served }
    if ($served -and $served -cne $Build) { Stop-With 20 ("POST-DEPLOYMENT VERIFICATION FAILED: the admin console shows build ""$served"", not ""$Build"". " + $(if ($Deploy) { 'THE DEPLOYMENT HAPPENED.' } else { '' })) }
    if (-not $served) { Stop-With 21 "DEPLOYED AND READ BACK, SERVED BUILD NOT CONFIRMED.`nWrangler shows the right deployment, but nobody confirmed the build id the Worker actually serves. Read it in the staging admin console, then run:`n  .\tools\deploy\deploy-staging.ps1 -Build $Build -ReadBackOnly -ServedBuild <the value shown>" }
    Say 'served build id confirmed by you'
    $script:code = 0
    Say ''
    Say ('RESULT: ' + $(if ($Deploy) { 'DEPLOYED AND VERIFIED.' } else { 'READ BACK AND VERIFIED.' }))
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
  # Temporary bundles. A failed cleanup is reported, never swallowed. Cannot run after a forced kill (taskkill /F,
  # a crash, power loss): no PowerShell finally can.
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
