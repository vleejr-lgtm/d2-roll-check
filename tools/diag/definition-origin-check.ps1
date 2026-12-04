<#
Read only: the SAME individual definition endpoint, probed with different Origin headers, to see how Bungie enforces the key's Origin
Header per endpoint. Only GET and OPTIONS requests to Bungie's public Platform API. Never prints the key (hidden input, not stored).
Prints per probe: HTTP status, Bungie ErrorCode / ErrorStatus, and the CORS and cache headers of the answer (names and values of
headers only; no body, no key). Each probe runs twice to show whether the answer is stable or cached.
Works in Windows PowerShell 5.1 and PowerShell 7.

  .\tools\diag\definition-origin-check.ps1
  .\tools\diag\definition-origin-check.ps1 -Hash 1363886209 -Type DestinyInventoryItemDefinition
#>
param([string]$Origin = 'https://d2rc-app-staging.d2commandcenter.workers.dev', [string]$Type = 'DestinyInventoryItemDefinition', [string]$Hash = '1363886209')
$ErrorActionPreference = 'Stop'
$Seen = 'access-control-allow-origin', 'access-control-allow-headers', 'access-control-allow-credentials', 'vary', 'cache-control', 'age', 'cf-cache-status', 'x-cache', 'content-type'
function Probe([string]$key, [string]$method, [string]$originHeader, [string]$path) {
  $h = @{}; if ($method -eq 'GET') { $h['X-API-Key'] = $key }
  if ($originHeader) { $h['Origin'] = $originHeader }
  if ($method -eq 'OPTIONS') { $h['Access-Control-Request-Method'] = 'GET'; $h['Access-Control-Request-Headers'] = 'x-api-key' }
  $code = 0; $body = ''; $hdr = $null
  try { $r = Invoke-WebRequest -UseBasicParsing -Method $method -Uri ('https://www.bungie.net/Platform' + $path) -Headers $h -TimeoutSec 20; $code = [int]$r.StatusCode; $body = [string]$r.Content; $hdr = $r.Headers }
  catch {
    $resp = $_.Exception.Response
    if ($resp) { $code = [int]$resp.StatusCode; try { $hdr = $resp.Headers } catch {} }
    if ($_.ErrorDetails -and $_.ErrorDetails.Message) { $body = $_.ErrorDetails.Message }
    elseif ($resp -and $resp.GetType().GetMethod('GetResponseStream')) { $sr = New-Object IO.StreamReader($resp.GetResponseStream()); $body = $sr.ReadToEnd() }
    elseif (-not $resp) { return 'no answer from Bungie: ' + $_.Exception.GetType().Name }
  }
  $res = "HTTP $code"
  try { $j = $body | ConvertFrom-Json; if ($null -ne $j.ErrorCode) { $res += ", ErrorCode $($j.ErrorCode) $($j.ErrorStatus)" } } catch {}
  $kv = @(); if ($hdr) { foreach ($n in $Seen) { $v = $null; try { $v = $hdr[$n] } catch {}; if ($v) { $kv += ($n + '=' + (($v | Out-String).Trim())) } } }
  $res + $(if ($kv.Count) { ' | ' + ($kv -join '; ') } else { '' })
}
$sec = Read-Host 'Paste the API Key shown in the Bungie developer portal (input hidden)' -AsSecureString
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)
try { $k = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
$def = "/Destiny2/Manifest/$Type/$Hash/"
$cases = [ordered]@{
  'staging Origin'                       = $Origin
  'no Origin'                            = ''
  'another Origin (https://example.invalid)' = 'https://example.invalid'
  'staging Origin with a trailing slash' = $Origin + '/'
  'staging Origin in upper case'         = $Origin.ToUpper().Replace('HTTPS://', 'https://')
  'the production Pages origin'          = 'https://vleejr-lgtm.github.io'
}
Write-Host "== same definition endpoint ($Type/$Hash), GET, twice each =="
foreach ($c in $cases.GetEnumerator()) { 1..2 | ForEach-Object { Write-Host ("{0,-44} #{1}: {2}" -f $c.Key, $_, (Probe $k 'GET' $c.Value $def)) } }
Write-Host "`n== the CORS preflight a browser sends first (OPTIONS) =="
foreach ($c in @('staging Origin', 'another Origin (https://example.invalid)')) { Write-Host ("{0,-44}    : {1}" -f $c, (Probe $k 'OPTIONS' $cases[$c] $def)) }
Write-Host "`n== other definition types and the manifest, with the staging Origin (is it this endpoint or every per definition endpoint?) =="
Write-Host ("manifest index                : " + (Probe $k 'GET' $Origin '/Destiny2/Manifest/'))
Write-Host ("a stat definition             : " + (Probe $k 'GET' $Origin '/Destiny2/Manifest/DestinyStatDefinition/1935470627/'))
Write-Host ("a plug set definition         : " + (Probe $k 'GET' $Origin '/Destiny2/Manifest/DestinyPlugSetDefinition/1/'))
Write-Host ("the item hash again, no Origin: " + (Probe $k 'GET' '' $def))

Write-Host "`n== is the answer tied to this one URL (an edge cache keyed by URL and Origin, not by key)? =="
Write-Host "Different valid item definitions, staging Origin (if these succeed while the first hash fails, the failure is specific to that URL):"
foreach ($x in '347366834', '3653573172', '1363886209') { Write-Host ("  item $x : " + (Probe $k 'GET' $Origin "/Destiny2/Manifest/DestinyInventoryItemDefinition/$x/")) }
$bust = [guid]::NewGuid().ToString('N').Substring(0, 12)
Write-Host "The first hash with a never used query string (a different URL for any cache; Bungie ignores unknown parameters):"
1..2 | ForEach-Object { Write-Host ("  ?probe=$bust #$_ : " + (Probe $k 'GET' $Origin ($def + '?probe=' + $bust))) }
$k = $null
Write-Host "`nNothing was changed. No key was printed."
