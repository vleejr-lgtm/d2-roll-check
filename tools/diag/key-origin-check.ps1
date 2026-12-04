<#
Read only diagnostic for "Origin header does not match the provided API key" (05J). Never prints a key, not even part of one.
It prints only: lengths, shapes, a short SHA-256 fingerprint (first 12 hex characters), HTTP status and Bungie's ErrorCode / ErrorStatus.
Changes nothing: only GET requests, to the staging site's public files and to Bungie's public Manifest endpoint.

The staging site answers an unauthenticated client with a redirect (its access gate), so the deployed side is read inside the owner's
signed in browser: run the console snippet in docs/05j-armor-mods-key-diagnostic.md step 1 and pass its fingerprint here.

Usage (PowerShell):
  .\tools\diag\key-origin-check.ps1 -DeployedFingerprint <12 hex from the console snippet>
It asks for the Bungie portal key as hidden input (never echoed, never stored, not on the command line).
#>
param([Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{12}$')][string]$DeployedFingerprint, [string]$Origin = 'https://d2rc-app-staging.d2commandcenter.workers.dev')
$ErrorActionPreference = 'Stop'
function Fingerprint([string]$s) { $b = [Text.Encoding]::UTF8.GetBytes($s); ([BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash($b)) -replace '-', '').Substring(0, 12).ToLower() }
function Shape([string]$s) { if ($s -match '^[0-9a-f]{32}$') { 'ok: 32 hex' } elseif ($s -match '^[A-Za-z0-9]{16,64}$') { 'plausible: ' + $s.Length + ' alphanumeric' } else { 'UNEXPECTED (length ' + $s.Length + ')' } }
function Probe([string]$key, [string]$originHeader, [string]$path) {
  # Works in Windows PowerShell 5.1 (WebException, response stream) and PowerShell 7 (HttpResponseException, ErrorDetails). Bungie answers errors with a JSON body.
  $h = @{ 'X-API-Key' = $key }; if ($originHeader) { $h['Origin'] = $originHeader }
  $code = 0; $body = ''
  try { $r = Invoke-WebRequest -UseBasicParsing -Uri ('https://www.bungie.net/Platform' + $path) -Headers $h -TimeoutSec 20; $code = [int]$r.StatusCode; $body = [string]$r.Content }
  catch {
    $resp = $_.Exception.Response
    if ($resp) { $code = [int]$resp.StatusCode }
    if ($_.ErrorDetails -and $_.ErrorDetails.Message) { $body = $_.ErrorDetails.Message }
    elseif ($resp -and $resp.GetType().GetMethod('GetResponseStream')) { $sr = New-Object IO.StreamReader($resp.GetResponseStream()); $body = $sr.ReadToEnd() }
    else { return "no answer from Bungie: " + $_.Exception.GetType().Name }
  }
  try { $j = $body | ConvertFrom-Json; "HTTP $code, ErrorCode $($j.ErrorCode), $($j.ErrorStatus)" } catch { "HTTP $code, no JSON answer" }
}
$sec = Read-Host 'Paste the API Key shown in the Bungie developer portal (input hidden)' -AsSecureString
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)
try { $k = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
$fp = Fingerprint $k
Write-Host ("portal key: shape " + (Shape $k) + ", fingerprint $fp")
Write-Host ("deployed fingerprint $DeployedFingerprint equals portal fingerprint: " + ($fp -eq $DeployedFingerprint))
$m = '/Destiny2/Manifest/'; $d = '/Destiny2/Manifest/DestinyInventoryItemDefinition/1363886209/'
Write-Host ("portal key + staging Origin (manifest)   : " + (Probe $k $Origin $m))
Write-Host ("portal key + staging Origin (definition) : " + (Probe $k $Origin $d))
Write-Host ("portal key + another Origin              : " + (Probe $k 'https://example.invalid' $m))
$k = $null
Write-Host "Nothing was changed. No key was printed."
