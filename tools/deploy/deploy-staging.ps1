<#
05M M16: owner-run STAGING Worker deployment wrapper. It verifies everything it can before anything is uploaded, and
by default it deploys nothing.

  .\tools\deploy\deploy-staging.ps1 -Build <build id>                          verification only (the default)
  .\tools\deploy\deploy-staging.ps1 -Build <build id> -Deploy -AuthorizeDeploy <build id>
  .\tools\deploy\deploy-staging.ps1 -Build <build id> -ReadBackOnly [-ServedBuild <id>]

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

Exit codes: 0 done and confirmed (or verification only passed) | 2 usage | 10 pre-deployment failure, nothing deployed |
20 DEPLOYED, but a post-deployment check failed | 21 deployed and Wrangler's read-back agrees, but the served build id was
not confirmed by you | 30 UNKNOWN OUTCOME of the deploy: do not retry, run -ReadBackOnly.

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
  [switch]$ReadBackOnly,
  [string]$ServedBuild = '',
  [int]$DryRunTimeoutSec = 300,
  [int]$DeployTimeoutSec = 600,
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
$inventory = Join-Path $PSScriptRoot 'site-inventory.js'

function Say([string]$m) { Write-Host $m }
function Stop-With([int]$c, [string]$m) { $script:code = $c; Say $m; throw 'D2RC-STOP' }
function Stop-Pre([string]$m) { Stop-With 10 ("PRE-DEPLOYMENT FAILURE: nothing was deployed. " + $m) }

function Quote-Arg([string]$a) {
  if ($a -ne '' -and $a -notmatch '[\s"]') { return $a }
  return '"' + ($a -replace '(\\*)"', '$1$1\"' -replace '(\\+)$', '$1$1') + '"'
}
# Runs a program with a time limit; never through a shell. Output is captured, not streamed.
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

$tmp = Join-Path ([IO.Path]::GetTempPath()) ('d2rc-deploy-' + [guid]::NewGuid().ToString('N'))
try {
  if (-not $Build) { $script:code = 2; Say 'Give -Build <build id>.'; throw 'D2RC-STOP' }
  if ($Deploy -and $ReadBackOnly) { $script:code = 2; Say 'Use either -Deploy or -ReadBackOnly, not both.'; throw 'D2RC-STOP' }
  if ($Target -ne 'staging') { Stop-Pre ('the target is "' + $Target + '". This wrapper only ever deploys staging; there is no production path here.') }
  $node = (Get-Command node -ErrorAction SilentlyContinue).Source
  if (-not $node) { Stop-Pre 'node is not on PATH.' }

  # Explicit authorization comes first, so a run that cannot deploy says so before doing any work.
  if ($Deploy) {
    $given = $AuthorizeDeploy
    if (-not $given -and (Test-Interactive)) { try { $given = Read-Host ("Type the build id " + $Build + " to authorize the real staging deployment") } catch { $given = '' } }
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

  New-Item -ItemType Directory -Path $tmp | Out-Null

  if ($ReadBackOnly) {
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
      Say ('To deploy: .\tools\deploy\deploy-staging.ps1 -Build ' + $Build + ' -Deploy -AuthorizeDeploy ' + $Build)
      $script:code = 0
    } else {
      # Last look before the upload: same checks, a fresh compile (it must come out identical), and the exact upload
      # command dry run once more against the staged file.
      $ev2 = Invoke-Guard @('env')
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

      # ---- the one real upload: the staged, verified file, no rebuild ----
      $real = Join-Path $tmp 'real'
      $since = [DateTime]::UtcNow.ToString('o')
      $script:phase = 'deploying'
      $script:deployRuns++
      Say 'deploying to STAGING now (one attempt, never retried)'
      $r = Invoke-Bounded $node (@($wr) + $upArgs + @('--outdir', $real)) $app $DeployTimeoutSec -Wrangler
      Show-Output $r
      if ($r.TimedOut -or $r.ExitCode -ne 0) {
        $why = if ($r.TimedOut) { 'it did not finish within ' + $DeployTimeoutSec + ' seconds and was stopped' } else { 'wrangler exited with code ' + $r.ExitCode }
        Stop-With 30 ("UNKNOWN OUTCOME: " + $why + ". The upload may or may not have happened. It was NOT retried and must not be retried blindly.`nCheck the real state with: .\tools\deploy\deploy-staging.ps1 -Build " + $Build + " -ReadBackOnly")
      }
      $script:phase = 'post'
      Say 'wrangler reports the deployment finished. Verifying what was really uploaded...'
      $hand = "`nDecide on a redeploy or a rollback by hand; this wrapper does neither."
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
    $rb = Invoke-Bounded $node @($wr, 'deployments', 'list', '--env', $Target, '--json') $app $ReadTimeoutSec -Wrangler
    $rbFile = Join-Path $tmp 'deployments.json'
    if ($rb.TimedOut -or $rb.ExitCode -ne 0) { Show-Output $rb; Stop-With 20 ("POST-DEPLOYMENT VERIFICATION FAILED: wrangler could not read the deployments back. " + $(if ($Deploy) { 'THE DEPLOYMENT HAPPENED.' } else { '' })) }
    [IO.File]::WriteAllText($rbFile, $rb.Out, (New-Object System.Text.UTF8Encoding($false)))
    $depArgs = @('deployment', '--file', $rbFile)
    if ($Deploy) { $depArgs += @('--since', $since) }
    $dv = Invoke-Guard $depArgs
    if (-not $dv.Ok) { Stop-With 20 ("POST-DEPLOYMENT VERIFICATION FAILED: " + $dv.Message + $(if ($Deploy) { "`nTHE DEPLOYMENT HAPPENED." } else { '' })) }
    $versionId = [string]$dv.Json.versionId
    # the tag is on the Worker version, never on the deployment: read that exact version, bounded, once
    $vr = Invoke-Bounded $node @($wr, 'versions', 'view', $versionId, '--env', $Target, '--json') $app $ReadTimeoutSec -Wrangler
    $vrFile = Join-Path $tmp 'version.json'
    if ($vr.TimedOut -or $vr.ExitCode -ne 0) { Show-Output $vr; Stop-With 20 ("POST-DEPLOYMENT VERIFICATION FAILED: wrangler could not read the deployed version back. " + $(if ($Deploy) { 'THE DEPLOYMENT HAPPENED. ' } else { '' }) + 'Check the Workers dashboard.') }
    [IO.File]::WriteAllText($vrFile, $vr.Out, (New-Object System.Text.UTF8Encoding($false)))
    $verArgs = @('version', '--file', $vrFile, '--id', $versionId, '--build', $Build, '--deployment', [string]$dv.Json.createdOn)
    if ($Deploy) { $verArgs += @('--since', $since) }
    $rv = Invoke-Guard $verArgs
    if (-not $rv.Ok) { Stop-With 20 ("POST-DEPLOYMENT VERIFICATION FAILED: " + $rv.Message + $(if ($Deploy) { "`nTHE DEPLOYMENT HAPPENED." } else { '' })) }
    # ---- the served build id: only you can read it, through the admin console's own sign in, Access and passkey ----
    $served = $ServedBuild
    if (-not $served -and (Test-Interactive)) { try { $served = Read-Host 'Open the staging admin console, read its Build value and type it here (Enter to skip)' } catch { $served = '' } }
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
    else { $script:code = 10; Say 'PRE-DEPLOYMENT FAILURE: nothing was deployed.' }
  }
} finally {
  # Temporary bundles. A failed cleanup is reported, never swallowed. Cannot run after a forced kill (taskkill /F,
  # a crash, power loss): no PowerShell finally can.
  if (Test-Path -LiteralPath $tmp) {
    try { Remove-Item -Recurse -Force -LiteralPath $tmp -ErrorAction Stop }
    catch { Say ('WARNING: cleanup of the temporary directory failed: ' + $_.Exception.Message); $script:cleanupFailed = $true }
    if (Test-Path -LiteralPath $tmp) { Say ('WARNING: the temporary directory still exists, remove it by hand: ' + $tmp); $script:cleanupFailed = $true }
  }
}
if ($script:cleanupFailed) { Say 'CLEANUP FAILED: see the warning above. This does not change the result above.' }
Say ('exit code ' + $script:code)
exit $script:code
