# The lock around a real deployment, for deploy-staging.ps1 and deploy-production.ps1. Records and decisions are in
# deploy-state.js; here is only what a running PowerShell has to do itself: hold the lock, stop a whole process tree, look for
# processes that are left over. Nothing here talks to a network or reads a credential.
# Works in Windows PowerShell 5.1 and PowerShell 7.

$script:handle = $null
function Test-OnWindows { return ([IO.Path]::DirectorySeparatorChar -eq '\') }

# One wrapper per environment. The file is opened without sharing and never deleted: the operating system closes it when this process
# ends, however it ends. That alone would free it while wrangler still runs, so the open attempt record (deploy-state.js) blocks as well.
# Returns '' or the reason.
function Enter-DeployLock([string]$Root, [string]$EnvName) {
  if ($script:handle) { return 'this run already holds the lock' }
  $f = Join-Path $Root ($EnvName + '.lock')
  try { $script:handle = New-Object IO.FileStream($f, [IO.FileMode]::OpenOrCreate, [IO.FileAccess]::ReadWrite, [IO.FileShare]::None) }
  catch { return ('ANOTHER DEPLOYMENT RUN HOLDS THE LOCK for ' + $EnvName + ' (' + $f + '). Wait until it has ended. Never delete this file.') }
  return ''
}
function Exit-DeployLock { if ($script:handle) { $script:handle.Dispose(); $script:handle = $null } }

# wrangler starts a second program that does the upload. The tree is stopped from the top while the first one still lives: once that is
# gone, its children cannot be found through it any more. Whether it worked is never assumed; Find-AttemptProcess looks.
function Stop-ProcessTree([Diagnostics.Process]$Process) {
  if (Test-OnWindows) { try { $null = & (Join-Path $env:SystemRoot 'System32\taskkill.exe') /PID $Process.Id /T /F 2>&1 } catch { } }
  else { try { $Process.Kill($true) } catch { } }
  try { if (-not $Process.HasExited) { $Process.Kill() } } catch { }
}

# Does a process of this attempt still exist? Both wrangler programs carry the attempt's random folder name in their command line.
# 'none' | 'found' | 'unknown' (something could not be read: never counted as none)
function Find-AttemptProcess([string]$Folder, [string]$StartedAt) {
  if ($Folder -notmatch '^[0-9a-f]{32}$') { return 'unknown' }
  try {
    if (Test-OnWindows) {
      $start = [DateTime]::Parse($StartedAt, [Globalization.CultureInfo]::InvariantCulture, [Globalization.DateTimeStyles]::RoundtripKind).ToUniversalTime()
      $boot = (Get-CimInstance Win32_OperatingSystem -ErrorAction Stop).LastBootUpTime.ToUniversalTime()
      if ($boot -gt $start.AddMinutes(2)) { return 'none' }   # no process survives a restart
      $all = @(Get-CimInstance Win32_Process -ErrorAction Stop | Where-Object { $_.ProcessId -ne $PID })
      if ($all.Count -lt 5) { return 'unknown' }
      if (@($all | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($Folder) }).Count) { return 'found' }
      # A program that starts or ends at this moment shows no command line. Those are followed until they are gone or can be read; one that
      # stays unreadable (another user's, a protected one) stays unknown.
      $dim = @($all | Where-Object { $_.Name -match '^node(\.exe)?$' -and -not $_.CommandLine -and $_.CreationDate -and $_.CreationDate.ToUniversalTime() -ge $start.AddMinutes(-2) })
      foreach ($d in $dim) {
        $state = 'unknown'
        for ($i = 0; $i -lt 25 -and $state -eq 'unknown'; $i++) {
          $p = Get-CimInstance Win32_Process -Filter ('ProcessId=' + $d.ProcessId) -ErrorAction Stop
          if (-not $p -or $p.CreationDate -ne $d.CreationDate) { $state = 'gone' }
          elseif ($p.CommandLine) { $state = if ($p.CommandLine.Contains($Folder)) { 'found' } else { 'other' } }
          else { Start-Sleep -Milliseconds 200 }
        }
        if ($state -eq 'found' -or $state -eq 'unknown') { return $state }
      }
      return 'none'
    }
    $unread = $false
    foreach ($d in (Get-ChildItem -LiteralPath '/proc' -Directory -ErrorAction Stop | Where-Object { $_.Name -match '^\d+$' -and $_.Name -ne [string]$PID })) {
      try { $c = [IO.File]::ReadAllText('/proc/' + $d.Name + '/cmdline') } catch { if (Test-Path -LiteralPath ('/proc/' + $d.Name)) { $unread = $true }; continue }
      if ($c.Contains($Folder)) { return 'found' }
    }
    if ($unread) { return 'unknown' }
    return 'none'
  } catch { return 'unknown' }
}

# For a rollback: does a program on this computer change this environment right now, started by hand or by a checkout from before the lock?
# Such an upload has no attempt record. Seen are wrangler commands that change something and the deploy scripts with -Deploy, as long as their
# command line says so; not a script typed into an open terminal before its wrangler runs, another computer, or the dashboard.
function Test-Counts([string]$CommandLine) { return $true }
function Test-ChangeCommand([string]$CommandLine, [string]$EnvName) {
  $c = $CommandLine.Replace([string][char]0, ' ')
  $scripts = @([regex]::Matches($c, '(?i)deploy-(staging|production)\.ps1') | ForEach-Object { $_.Groups[1].Value })
  if ($scripts.Count) { return ($scripts -contains $EnvName -and $c -match '(?i)\s[-\u2013\u2014\u2015]Deploy([\s:"'']|$)') }
  if ($c -match '(?i)\s--dry-run([\s=]|$)' -and $c -notmatch '(?i)\s--dry-run[\s=]+["'']?false') { return $false }
  if ($c -notmatch '(?i)wrangler.*?[\s"''](deploy|publish|rollback|delete|(d1["'']?\s+["'']?migrations["'']?\s+["'']?apply)|(versions["'']?\s+["'']?(upload|deploy))|(triggers["'']?\s+["'']?deploy)|(secret["'']?\s+["'']?(put|delete|bulk)))(["''\s]|$)') { return $false }
  # a command that names another environment is not ours; one that names none could be
  $named = @([regex]::Matches(($c -replace '(?i)^.*?wrangler', ''), '(?i)\s(?:--env|-e)[\s=]+["'']?([\w-]+)') | ForEach-Object { $_.Groups[1].Value })
  return ($named.Count -eq 0 -or $named -contains $EnvName)
}
# '' = nothing found; otherwise what was found, or why it cannot be told. Only an empty answer means free
function Find-Change([string]$EnvName) {
  try {
    $found = @()
    if (Test-OnWindows) {
      $all = @(Get-CimInstance Win32_Process -ErrorAction Stop | Where-Object { $_.ProcessId -ne $PID })
      if ($all.Count -lt 5) { return 'the programs that run on this computer could not be listed' }
      foreach ($x in ($all | Where-Object { $_.Name -match '^(node|powershell|pwsh)(\.exe)?$' })) {
        $line = [string]$x.CommandLine
        # one that starts or ends at this moment shows none: followed until it is gone or can be read
        for ($i = 0; $i -lt 25 -and -not $line; $i++) {
          Start-Sleep -Milliseconds 200
          $p = Get-CimInstance Win32_Process -Filter ('ProcessId=' + $x.ProcessId) -ErrorAction Stop
          if (-not $p -or $p.CreationDate -ne $x.CreationDate) { $line = '-' } else { $line = [string]$p.CommandLine }
        }
        if (-not $line) { if ($x.Name -match '^node') { return ('what the program ' + $x.Name + ' (process ' + $x.ProcessId + ') does could not be read, so it could be an upload. If it stays, it belongs to another user or to Windows: run this once in an administrator terminal') } }
        elseif ((Test-ChangeCommand $line $EnvName) -and (Test-Counts $line)) { $found += ($x.Name + ' (process ' + $x.ProcessId + ')') }
      }
    } else {
      foreach ($d in (Get-ChildItem -LiteralPath '/proc' -Directory -ErrorAction Stop | Where-Object { $_.Name -match '^\d+$' -and $_.Name -ne [string]$PID })) {
        try { $line = [IO.File]::ReadAllText('/proc/' + $d.Name + '/cmdline') } catch { if (Test-Path -LiteralPath ('/proc/' + $d.Name)) { return ('what process ' + $d.Name + ' does could not be read') }; continue }
        $exe = ($line -split [char]0)[0] -replace '^.*/', ''
        if ($exe -match '^(node|pwsh)$' -and (Test-ChangeCommand $line $EnvName) -and (Test-Counts $line)) { $found += ($exe + ' (process ' + $d.Name + ')') }
      }
    }
    if ($found.Count) { return ('a program that changes ' + $EnvName + ' is running on this computer: ' + ($found -join ', ')) }
    return ''
  } catch { return ('the programs that run on this computer could not be read (' + $_.Exception.Message + ')') }
}
Export-ModuleMember -Function Enter-DeployLock, Exit-DeployLock, Stop-ProcessTree, Find-AttemptProcess, Test-ChangeCommand, Find-Change
