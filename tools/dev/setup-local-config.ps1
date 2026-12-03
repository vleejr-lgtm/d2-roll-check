# Local development only. Writes config.js (gitignored) next to index.html so the app can talk to Bungie
# from https://localhost:8443/. The values never go into any tracked file and are never shown in the player
# interface. Run once from the repository root:  powershell -File tools\dev\setup-local-config.ps1
#
# In your own Bungie application (bungie.net/en/Application) set:
#   Origin Header : https://localhost:8443
#   Redirect URL  : https://localhost:8443/
#   OAuth Client Type: Public
param([string]$Out = (Join-Path (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)) 'config.js'))

function Read-Hidden([string]$Prompt) {
  $s = Read-Host -Prompt $Prompt -AsSecureString
  $b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)
  try { [Runtime.InteropServices.Marshal]::PtrToStringBSTR($b) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b) }
}
$key = (Read-Hidden 'Bungie API key (32 hex characters)').Trim()
if ($key -notmatch '^[0-9a-fA-F]{32}$') { Write-Error 'That is not a 32 character API key. Nothing was written.'; exit 1 }
$cid = (Read-Host -Prompt 'OAuth client id (digits)').Trim()
if ($cid -notmatch '^[0-9]{1,10}$') { Write-Error 'That is not a numeric client id. Nothing was written.'; exit 1 }
$text = "window.D2RC_CONFIG = { apiKey: '$key', clientId: '$cid' };`n"
[IO.File]::WriteAllText($Out, $text, (New-Object Text.UTF8Encoding($false)))
Write-Host "Wrote $Out (gitignored). Reload the app."
