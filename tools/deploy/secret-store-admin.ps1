<#
05M M17: one-time, interactive provisioning of a secret into the DPAPI-protected store (secret-store.psm1).

This is the owner's own hands typing the value once, exactly like the Read-Host prompt build-staging-site.ps1
used before -- it is not a "fallback" in the sense the M17 authorization forbids (that clause is about the
automated RETRIEVAL path never silently falling back to Read-Host; provisioning has always needed a human to
type the value in somewhere, once, and this is that step, done deliberately and only here).

Only the staging API key is provisioned by this change (M17's own authorization: "prioritize the staging API key
integration... do not provision real entries for client secrets, encryption keys or deployment credentials").
This script accepts any -Name so the store stays key-agnostic for later onboarding, but nothing calls it for any
other secret in this change.

  .\tools\deploy\secret-store-admin.ps1 -Name staging-api-key

Works in Windows PowerShell 5.1 and PowerShell 7. Windows only (DPAPI).
#>
param([Parameter(Mandatory)][string]$Name, [string]$Root = '')
$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSScriptRoot 'secret-store.psm1') -Force

$sec = Read-Host "Value to store under name '$Name' (hidden)" -AsSecureString
try {
  $path = Protect-D2RCSecret -Name $Name -Value $sec -Root:$Root
  Write-Host "Stored. Path: $path"
  Write-Host 'This file is DPAPI-protected to your Windows account and this machine. It is useless copied elsewhere or read by another account.'
} finally {
  if ($sec) { $sec.Dispose() }
  Remove-Variable sec -ErrorAction SilentlyContinue
}
