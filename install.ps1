<#
.SYNOPSIS
  Portable Windows Installer for Herdr IT Command Center (ITCC).
.DESCRIPTION
  Installs ITCC layouts, mods, assets, and scoped keyboard shortcuts into Herdr Desktop
  without modifying Herdr core or requiring administrator privileges.
#>
[CmdletBinding()]
param(
  [string]$HerdrHome = "",
  [string]$MinHerdrVersion = "0.1.20",
  [switch]$Force,
  [switch]$SkipHerdrCheck
)

$ErrorActionPreference = "Stop"
$PackageRoot = $PSScriptRoot
$VersionFile = Join-Path $PackageRoot "VERSION"
$AppVersion = if (Test-Path $VersionFile) { (Get-Content $VersionFile -Raw).Trim() } else { "0.1.0" }

if ([string]::IsNullOrWhiteSpace($HerdrHome)) {
  if (-not [string]::IsNullOrWhiteSpace($env:HERDR_APP_HOME)) {
    $HerdrHome = $env:HERDR_APP_HOME
  } else {
    $HerdrHome = Join-Path $HOME ".config\herdr-app"
  }
}

function Write-Utf8NoBom {
  param([string]$Path, [string]$Content)
  $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
  [System.IO.File]::WriteAllText($Path, $Content, $utf8NoBom)
}

function Compare-SemVer {
  param([string]$Actual, [string]$Required)
  $a = ($Actual -replace '[^0-9\.]', '').Split('.') | ForEach-Object { [int]($_) }
  $r = ($Required -replace '[^0-9\.]', '').Split('.') | ForEach-Object { [int]($_) }
  for ($i = 0; $i -lt 3; $i++) {
    $av = if ($i -lt $a.Count) { $a[$i] } else { 0 }
    $rv = if ($i -lt $r.Count) { $r[$i] } else { 0 }
    if ($av -gt $rv) { return 1 }
    if ($av -lt $rv) { return -1 }
  }
  return 0
}

Write-Host "=================================================="
Write-Host " Herdr IT Command Center Installer v$AppVersion"
Write-Host "=================================================="

# [1/7] Checking Herdr installation
Write-Host "[1/7] Checking Herdr installation"
$HerdrVersion = "unknown"
$HerdrAppCmd = Get-Command "herdr-app" -ErrorAction SilentlyContinue
$HcCmd = Get-Command "hc" -ErrorAction SilentlyContinue

if (-not $SkipHerdrCheck) {
  if (-not $HerdrAppCmd) {
    throw "Herdr Desktop CLI ('herdr-app') was not found on PATH. Install Herdr Desktop >= $MinHerdrVersion first."
  }
  if (-not $HcCmd) {
    throw "Herdr Core CLI ('hc') was not found on PATH. Ensure Herdr Core is installed alongside Herdr Desktop."
  }
  $verRaw = (& herdr-app --version 2>&1 | Out-String).Trim()
  if ($verRaw -match '(\d+\.\d+\.\d+)') {
    $HerdrVersion = $Matches[1]
    if ((Compare-SemVer -Actual $HerdrVersion -Required $MinHerdrVersion) -lt 0) {
      throw "Unsupported Herdr Desktop version $HerdrVersion. Minimum required version is $MinHerdrVersion."
    }
  } else {
    throw "Could not parse Herdr Desktop version from output: $verRaw"
  }
  Write-Host "      Detected herdr-app $HerdrVersion | Target home: $HerdrHome"
} else {
  Write-Host "      Herdr binary check skipped (isolated mode) | Target home: $HerdrHome"
}

# [2/7] Validating dependencies
Write-Host "[2/7] Validating dependencies"
if ($PSVersionTable.PSVersion.Major -lt 5) {
  throw "PowerShell 5.1 or newer is required."
}
$GitCmd = Get-Command "git" -ErrorAction SilentlyContinue
$NodeCmd = Get-Command "node" -ErrorAction SilentlyContinue
Write-Host ("      PowerShell: {0} | Git: {1} | Node.js: {2}" -f $PSVersionTable.PSVersion.ToString(), $(if ($GitCmd) { "found" } else { "missing (optional for non-Git)" }), $(if ($NodeCmd) { "found" } else { "missing (optional)" }))

$OptionalProviders = @("agy", "claude", "codex", "opencode", "gemini")
$FoundProviders = @()
foreach ($p in $OptionalProviders) {
  if (Get-Command $p -ErrorAction SilentlyContinue) { $FoundProviders += $p }
}
Write-Host ("      Detected coding agent CLIs (optional): {0}" -f $(if ($FoundProviders.Count -gt 0) { $FoundProviders -join ", " } else { "none (configure later in Agents)" }))

# [3/7] Backing up configuration
Write-Host "[3/7] Backing up configuration"
$LayoutsDir = Join-Path $HerdrHome "layouts"
$ModsDir = Join-Path $HerdrHome "mods"
$TargetModDir = Join-Path $ModsDir "itcc"
$DataDir = Join-Path $HerdrHome "data\itcc"
$KeysFile = Join-Path $HerdrHome "keys.json"

New-Item -ItemType Directory -Force -Path $LayoutsDir, $ModsDir, $DataDir | Out-Null

$Stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$BackupDir = Join-Path $HerdrHome "backups\pre-install-$Stamp"
$BackedUp = $false

$ConflictLayout = Join-Path $LayoutsDir "it-command-center.json"
$ConflictSvg = Join-Path $LayoutsDir "it-command-center.svg"
if ((Test-Path $ConflictLayout) -or (Test-Path $TargetModDir) -or (Test-Path $KeysFile)) {
  if ((Test-Path $TargetModDir) -and -not (Test-Path (Join-Path $TargetModDir "mod.json")) -and -not $Force) {
    throw "Naming conflict: '$TargetModDir' exists and does not appear to be an ITCC mod. Re-run with -Force to overwrite."
  }
  New-Item -ItemType Directory -Force -Path $BackupDir | Out-Null
  if (Test-Path $ConflictLayout) { Copy-Item -Force $ConflictLayout $BackupDir; $BackedUp = $true }
  if (Test-Path $ConflictSvg) { Copy-Item -Force $ConflictSvg $BackupDir; $BackedUp = $true }
  if (Test-Path $KeysFile) { Copy-Item -Force $KeysFile $BackupDir; $BackedUp = $true }
  if (Test-Path $TargetModDir) {
    Copy-Item -Recurse -Force $TargetModDir (Join-Path $BackupDir "mods-itcc")
    $BackedUp = $true
  }
}
Write-Host $(if ($BackedUp) { "      Backup saved to: $BackupDir" } else { "      Fresh target; no existing ITCC files to back up." })

try {
  # [4/7] Installing layouts and mods
  Write-Host "[4/7] Installing layouts and mods"
  $SrcLayouts = Join-Path $PackageRoot "layouts"
  $SrcMod = Join-Path $PackageRoot "mods\itcc"
  if (-not (Test-Path (Join-Path $SrcLayouts "it-command-center.json"))) {
    throw "Package is incomplete: missing layouts\it-command-center.json"
  }
  if (-not (Test-Path (Join-Path $SrcMod "main.js"))) {
    throw "Package is incomplete: missing mods\itcc\main.js"
  }
  Copy-Item -Force (Join-Path $SrcLayouts "it-command-center.json") $LayoutsDir
  Copy-Item -Force (Join-Path $SrcLayouts "it-command-center.svg") $LayoutsDir
  if (Test-Path $TargetModDir) {
    Remove-Item -Recurse -Force $TargetModDir
  }
  Copy-Item -Recurse -Force $SrcMod $TargetModDir

  # [5/7] Configuring resources
  Write-Host "[5/7] Configuring resources"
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

  $NowIso = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")
  $EmptyStores = @{
    "workspaces.v1.json" = @{ schemaVersion = 1; updatedAt = $NowIso; activeWorkspaceId = $null; migratedFromLegacy = $true; workspaces = @() }
    "tasks.v1.json"      = @{ schemaVersion = 1; tasks = @() }
    "messages.v1.json"   = @{ schemaVersion = 1; messages = @(); archivedThreads = @() }
    "notifications.v1.json" = @{ schemaVersion = 1; notifications = @() }
    "approvals.v1.json"  = @{ schemaVersion = 1; approvals = @() }
    "memory.v1.json"     = @{ schemaVersion = 1; records = @() }
    "learning.v1.json"   = @{ schemaVersion = 1; policy = @{ mode = "automatic" }; evaluations = @(); rejections = @() }
  }
  foreach ($fileName in $EmptyStores.Keys) {
    $dest = Join-Path $DataDir $fileName
    if (-not (Test-Path $dest)) {
      Write-Utf8NoBom -Path $dest -Content (($EmptyStores[$fileName] | ConvertTo-Json -Depth 8) + "`n")
    }
  }

  $MetaPath = Join-Path $DataDir "install-meta.v1.json"
  $MetaObj = [ordered]@{
    schemaVersion = 1
    version       = $AppVersion
    installedAt   = $NowIso
    updatedAt     = $NowIso
    herdrVersion  = $HerdrVersion
    layoutName    = "it-command-center"
    installMode   = "portable"
  }
  Write-Utf8NoBom -Path $MetaPath -Content (($MetaObj | ConvertTo-Json -Depth 4) + "`n")

  # [6/7] Validating installation
  Write-Host "[6/7] Validating installation"
  if (-not (Test-Path (Join-Path $TargetModDir "main.js")) -or -not (Test-Path (Join-Path $LayoutsDir "it-command-center.json"))) {
    throw "Post-install verification failed: installed files missing."
  }
  if (-not $SkipHerdrCheck -and $HerdrAppCmd) {
    & herdr-app check $TargetModDir | Out-Null
    if ($LASTEXITCODE -ne 0) {
      throw "herdr-app check failed with exit code $LASTEXITCODE."
    }
  }
} catch {
  Write-Warning "Installation failed: $($_.Exception.Message)"
  if ($BackedUp -and (Test-Path $BackupDir)) {
    Write-Host "Rolling back changes from $BackupDir ..."
    if (Test-Path (Join-Path $BackupDir "it-command-center.json")) { Copy-Item -Force (Join-Path $BackupDir "it-command-center.json") $LayoutsDir }
    if (Test-Path (Join-Path $BackupDir "it-command-center.svg")) { Copy-Item -Force (Join-Path $BackupDir "it-command-center.svg") $LayoutsDir }
    if (Test-Path (Join-Path $BackupDir "keys.json")) { Copy-Item -Force (Join-Path $BackupDir "keys.json") $KeysFile }
    if (Test-Path (Join-Path $BackupDir "mods-itcc")) {
      if (Test-Path $TargetModDir) { Remove-Item -Recurse -Force $TargetModDir }
      Copy-Item -Recurse -Force (Join-Path $BackupDir "mods-itcc") $TargetModDir
    }
  }
  throw
}

# [7/7] Installation completed
Write-Host "[7/7] Installation completed"
Write-Host ""
Write-Host "To activate IT Command Center in Herdr Desktop:"
Write-Host "  1. Open Herdr Desktop (herdr-app)"
Write-Host "  2. Run: herdr-app do layout.switch --name it-command-center"
Write-Host "     (or press Ctrl+Shift+P -> 'Switch to IT Command Center')"
Write-Host "  3. Open Workspaces -> [ + CREATE WORKSPACE ] to add your first project."
