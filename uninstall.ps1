<#
.SYNOPSIS
  Safely uninstalls Herdr IT Command Center without removing Herdr Desktop or unrelated mods.
.DESCRIPTION
  Removes ITCC-owned layouts, mods, and scoped keybindings. Preserves user data by default;
  requires explicit -RemoveData and confirmation to delete data\itcc.
#>
[CmdletBinding()]
param(
  [string]$HerdrHome = "",
  [switch]$RemoveData,
  [switch]$Yes
)

$ErrorActionPreference = "Stop"
if ([string]::IsNullOrWhiteSpace($HerdrHome)) {
  if (-not [string]::IsNullOrWhiteSpace($env:HERDR_APP_HOME)) {
    $HerdrHome = $env:HERDR_APP_HOME
  } else {
    $HerdrHome = Join-Path $HOME ".config\herdr-app"
  }
}

if (-not $Yes) {
  $reply = Read-Host "Uninstall Herdr IT Command Center from '$HerdrHome'? (y/N)"
  if ($reply -notin @("y", "Y", "yes", "YES")) {
    Write-Host "Uninstall cancelled."
    exit 0
  }
}

$LayoutsDir = Join-Path $HerdrHome "layouts"
$TargetModDir = Join-Path $HerdrHome "mods\itcc"
$DataDir = Join-Path $HerdrHome "data\itcc"
$KeysFile = Join-Path $HerdrHome "keys.json"

Write-Host "[1/3] Removing ITCC-owned layouts and mods"
foreach ($f in @("it-command-center.json", "it-command-center.svg")) {
  $p = Join-Path $LayoutsDir $f
  if (Test-Path $p) { Remove-Item -Force $p }
}
if (Test-Path $TargetModDir) { Remove-Item -Recurse -Force $TargetModDir }

Write-Host "[2/3] Removing ITCC-scoped keybindings from keys.json"
if (Test-Path $KeysFile) {
  $Existing = Get-Content $KeysFile -Raw | ConvertFrom-Json
  $Next = [ordered]@{}
  foreach ($prop in $Existing.PSObject.Properties) {
    if ($prop.Name -ne "layout:it-command-center") {
      $Next[$prop.Name] = $prop.Value
    }
  }
  $Next | ConvertTo-Json -Depth 10 | Set-Content -Path $KeysFile -Encoding UTF8
}

Write-Host "[3/3] Handling user data"
if ($RemoveData) {
  if (-not $Yes) {
    $confirmData = Read-Host "PERMANENTLY delete all ITCC workspaces, tasks, memory, and skills in '$DataDir'? Type DELETE to confirm"
    if ($confirmData -ne "DELETE") {
      Write-Host "User data preserved at '$DataDir'."
      exit 0
    }
  }
  if (Test-Path $DataDir) {
    Remove-Item -Recurse -Force $DataDir
    Write-Host "Removed user data directory '$DataDir'."
  }
} else {
  Write-Host "User data preserved at '$DataDir'."
}
Write-Host "Herdr IT Command Center uninstalled. Herdr Desktop and unrelated mods/layouts remain intact."
