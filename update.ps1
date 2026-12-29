<#
.SYNOPSIS
  Upgrades an existing Herdr IT Command Center installation while preserving user data.
.DESCRIPTION
  Backs up existing application files and user data, upgrades ITCC-owned files only,
  preserves unrelated Herdr settings/mods, validates the upgrade, and rolls back on failure.
#>
[CmdletBinding()]
param(
  [string]$HerdrHome = "",
  [switch]$SkipHerdrCheck
)

$ErrorActionPreference = "Stop"

function Write-Utf8NoBom {
  param([string]$Path, [string]$Content)
  $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
  [System.IO.File]::WriteAllText($Path, $Content, $utf8NoBom)
}

$PackageRoot = $PSScriptRoot
$VersionFile = Join-Path $PackageRoot "VERSION"
$NewVersion = if (Test-Path $VersionFile) { (Get-Content $VersionFile -Raw).Trim() } else { "0.1.0" }

if ([string]::IsNullOrWhiteSpace($HerdrHome)) {
  if (-not [string]::IsNullOrWhiteSpace($env:HERDR_APP_HOME)) {
    $HerdrHome = $env:HERDR_APP_HOME
  } else {
    $HerdrHome = Join-Path $HOME ".config\herdr-app"
  }
}

$LayoutsDir = Join-Path $HerdrHome "layouts"
$TargetModDir = Join-Path $HerdrHome "mods\itcc"
$DataDir = Join-Path $HerdrHome "data\itcc"
$KeysFile = Join-Path $HerdrHome "keys.json"
$MetaPath = Join-Path $DataDir "install-meta.v1.json"

if (-not (Test-Path $TargetModDir)) {
  throw "IT Command Center is not currently installed at '$TargetModDir'. Run install.ps1 for a fresh installation."
}

$OldVersion = "unknown"
$PrevMeta = $null
if (Test-Path $MetaPath) {
  $PrevMeta = Get-Content $MetaPath -Raw | ConvertFrom-Json
  if ($PrevMeta.version) { $OldVersion = $PrevMeta.version }
}

Write-Host "[1/5] Preparing upgrade: $OldVersion -> $NewVersion"
$Stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$BackupDir = Join-Path $HerdrHome "backups\pre-upgrade-$Stamp"
New-Item -ItemType Directory -Force -Path $BackupDir | Out-Null

if (Test-Path (Join-Path $LayoutsDir "it-command-center.json")) { Copy-Item -Force (Join-Path $LayoutsDir "it-command-center.json") $BackupDir }
if (Test-Path (Join-Path $LayoutsDir "it-command-center.svg")) { Copy-Item -Force (Join-Path $LayoutsDir "it-command-center.svg") $BackupDir }
if (Test-Path $KeysFile) { Copy-Item -Force $KeysFile $BackupDir }
Copy-Item -Recurse -Force $TargetModDir (Join-Path $BackupDir "mods-itcc")
if (Test-Path $DataDir) { Copy-Item -Recurse -Force $DataDir (Join-Path $BackupDir "data-itcc") }
Write-Host "      Backup saved to: $BackupDir"

try {
  Write-Host "[2/5] Upgrading ITCC-owned layouts, themes, and mods (preserving user data)"
  Copy-Item -Force (Join-Path $PackageRoot "layouts\it-command-center.json") $LayoutsDir
  Copy-Item -Force (Join-Path $PackageRoot "layouts\it-command-center.svg") $LayoutsDir
  $ThemesDir = Join-Path $HerdrHome "themes"
  New-Item -ItemType Directory -Force -Path $ThemesDir | Out-Null
  if (Test-Path (Join-Path $PackageRoot "themes")) {
    Copy-Item -Force (Join-Path $PackageRoot "themes\*.json") $ThemesDir
  }
  Remove-Item -Recurse -Force $TargetModDir
  Copy-Item -Recurse -Force (Join-Path $PackageRoot "mods\itcc") $TargetModDir

  Write-Host "[3/5] Updating scoped keyboard shortcuts"
  $SrcKeysPath = Join-Path $PackageRoot "keys.json"
  if (Test-Path $SrcKeysPath) {
    $SrcKeys = Get-Content $SrcKeysPath -Raw | ConvertFrom-Json
    $TargetKeys = [ordered]@{}
    if (Test-Path $KeysFile) {
      $ExistingKeys = Get-Content $KeysFile -Raw | ConvertFrom-Json
      foreach ($prop in $ExistingKeys.PSObject.Properties) {
        $TargetKeys[$prop.Name] = $prop.Value
      }
    }
    $TargetKeys["layout:it-command-center"] = $SrcKeys."layout:it-command-center"
    Write-Utf8NoBom -Path $KeysFile -Content (($TargetKeys | ConvertTo-Json -Depth 10) + "`n")
  }

  Write-Host "[4/5] Updating installation metadata"
  $NowIso = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")
  $HerdrVersion = if ($PrevMeta -and $PrevMeta.herdrVersion) { $PrevMeta.herdrVersion } else { "unknown" }
  if (-not $SkipHerdrCheck -and (Get-Command "herdr-app" -ErrorAction SilentlyContinue)) {
    $verRaw = (& herdr-app --version 2>&1 | Out-String).Trim()
    if ($verRaw -match '(\d+\.\d+\.\d+)') { $HerdrVersion = $Matches[1] }
  }
  $MetaObj = [ordered]@{
    schemaVersion   = 1
    version         = $NewVersion
    previousVersion = $OldVersion
    installedAt     = if ($PrevMeta -and $PrevMeta.installedAt) { $PrevMeta.installedAt } else { $NowIso }
    updatedAt       = $NowIso
    herdrVersion    = $HerdrVersion
    layoutName      = "it-command-center"
    installMode     = "portable"
  }
  New-Item -ItemType Directory -Force -Path $DataDir | Out-Null
  Write-Utf8NoBom -Path $MetaPath -Content (($MetaObj | ConvertTo-Json -Depth 4) + "`n")

  Write-Host "[5/5] Validating upgraded installation"
  if (-not (Test-Path (Join-Path $TargetModDir "main.js"))) {
    throw "Upgraded mod missing main.js"
  }
  if (-not $SkipHerdrCheck -and (Get-Command "herdr-app" -ErrorAction SilentlyContinue)) {
    & herdr-app check $TargetModDir | Out-Null
    if ($LASTEXITCODE -ne 0) {
      throw "herdr-app check failed with exit code $LASTEXITCODE."
    }
  }
  Write-Host "Upgrade completed successfully ($OldVersion -> $NewVersion). User data preserved."
} catch {
  Write-Warning "Upgrade failed: $($_.Exception.Message). Rolling back to $OldVersion ..."
  if (Test-Path (Join-Path $BackupDir "it-command-center.json")) { Copy-Item -Force (Join-Path $BackupDir "it-command-center.json") $LayoutsDir }
  if (Test-Path (Join-Path $BackupDir "it-command-center.svg")) { Copy-Item -Force (Join-Path $BackupDir "it-command-center.svg") $LayoutsDir }
  if (Test-Path (Join-Path $BackupDir "keys.json")) { Copy-Item -Force (Join-Path $BackupDir "keys.json") $KeysFile }
  if (Test-Path (Join-Path $BackupDir "mods-itcc")) {
    if (Test-Path $TargetModDir) { Remove-Item -Recurse -Force $TargetModDir }
    Copy-Item -Recurse -Force (Join-Path $BackupDir "mods-itcc") $TargetModDir
  }
  if (Test-Path (Join-Path $BackupDir "data-itcc")) {
    Copy-Item -Recurse -Force (Join-Path $BackupDir "data-itcc\*") $DataDir
  }
  throw
}
