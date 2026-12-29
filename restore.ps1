<#
.SYNOPSIS
  Restores a Herdr IT Command Center backup ZIP with integrity validation and path remapping.
.PARAMETER BackupZip
  Path to the backup ZIP created by backup.ps1.
.PARAMETER OldRoot
  Optional original project root prefix to remap (e.g., "C:\Users\olduser\projects").
.PARAMETER NewRoot
  Optional target laptop project root prefix (e.g., "D:\Work\projects").
.PARAMETER ConflictStrategy
  "Skip" (default: keep existing files), "Overwrite" (replace existing), or "Merge" (merge arrays by primary ID).
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [string]$BackupZip,
  [string]$HerdrHome = "",
  [string]$OldRoot = "",
  [string]$NewRoot = "",
  [ValidateSet("Skip", "Overwrite", "Merge")]
  [string]$ConflictStrategy = "Skip"
)

$ErrorActionPreference = "Stop"
if (-not (Test-Path $BackupZip)) {
  throw "Backup ZIP not found: '$BackupZip'"
}
if ([string]::IsNullOrWhiteSpace($HerdrHome)) {
  if (-not [string]::IsNullOrWhiteSpace($env:HERDR_APP_HOME)) {
    $HerdrHome = $env:HERDR_APP_HOME
  } else {
    $HerdrHome = Join-Path $HOME ".config\herdr-app"
  }
}

$DataDir = Join-Path $HerdrHome "data\itcc"
New-Item -ItemType Directory -Force -Path $DataDir | Out-Null

$StageDir = Join-Path ([System.IO.Path]::GetTempPath()) ("itcc-rst-" + [guid]::NewGuid().ToString("N").Substring(0, 8))
New-Item -ItemType Directory -Force -Path $StageDir | Out-Null

try {
  Expand-Archive -Path $BackupZip -DestinationPath $StageDir -Force
  $ManifestPath = Join-Path $StageDir "backup-manifest.json"
  if (-not (Test-Path $ManifestPath)) {
    throw "Invalid backup archive: missing backup-manifest.json"
  }
  $Manifest = Get-Content $ManifestPath -Raw | ConvertFrom-Json
  $DataStage = Join-Path $StageDir "data"

  Write-Host "[1/3] Verifying backup integrity..."
  foreach ($prop in $Manifest.files.PSObject.Properties) {
    $filePath = Join-Path $DataStage $prop.Name
    if (-not (Test-Path $filePath)) {
      throw "Backup integrity check failed: missing '$($prop.Name)'"
    }
    $actualHash = (Get-FileHash -Path $filePath -Algorithm SHA256).Hash
    if ($actualHash -ne $prop.Value) {
      throw "Backup integrity check failed: SHA-256 mismatch on '$($prop.Name)'"
    }
  }

  Write-Host "[2/3] Applying directory remapping & conflict strategy ($ConflictStrategy)..."
  $PreRestoreBkp = Join-Path $HerdrHome ("backups\pre-restore-" + (Get-Date -Format "yyyyMMdd-HHmmss"))
  New-Item -ItemType Directory -Force -Path $PreRestoreBkp | Out-Null
  if (Test-Path $DataDir) { Copy-Item -Recurse -Force "$DataDir\*" $PreRestoreBkp -ErrorAction SilentlyContinue }

  $HasRemap = (-not [string]::IsNullOrWhiteSpace($OldRoot)) -and (-not [string]::IsNullOrWhiteSpace($NewRoot))
  $OldNormFwd = $OldRoot.Replace('\', '/')
  $NewNormFwd = $NewRoot.Replace('\', '/')

  $RestoredCount = 0
  $SkippedCount = 0
  foreach ($prop in $Manifest.files.PSObject.Properties) {
    $name = $prop.Name
    $raw = Get-Content (Join-Path $DataStage $name) -Raw
    if ($HasRemap) {
      $raw = $raw.Replace($OldRoot.Replace('\', '\\'), $NewRoot.Replace('\', '\\'))
      $raw = $raw.Replace($OldNormFwd, $NewNormFwd)
    }
    $dest = Join-Path $DataDir $name
    if ((Test-Path $dest) -and ($ConflictStrategy -eq "Skip")) {
      $SkippedCount++
      continue
    }
    if ((Test-Path $dest) -and ($ConflictStrategy -eq "Merge")) {
      $existingObj = Get-Content $dest -Raw | ConvertFrom-Json
      $incomingObj = $raw | ConvertFrom-Json
      $idKeys = @{
        "workspaces.v1.json"    = @{ arr = "workspaces"; id = "workspace_id" }
        "tasks.v1.json"         = @{ arr = "tasks"; id = "task_id" }
        "messages.v1.json"      = @{ arr = "messages"; id = "message_id" }
        "notifications.v1.json" = @{ arr = "notifications"; id = "notification_id" }
        "approvals.v1.json"     = @{ arr = "approvals"; id = "approval_id" }
        "memory.v1.json"        = @{ arr = "records"; id = "memory_id" }
        "skills.v1.json"        = @{ arr = "skills"; id = "skill_id" }
      }
      if ($idKeys.ContainsKey($name)) {
        $spec = $idKeys[$name]
        $curList = @($existingObj.($spec.arr))
        $seen = @{}
        foreach ($item in $curList) { $seen[[string]$item.($spec.id)] = $true }
        foreach ($item in @($incomingObj.($spec.arr))) {
          if (-not $seen.ContainsKey([string]$item.($spec.id))) { $curList += $item }
        }
        $existingObj.($spec.arr) = $curList
        $existingObj | ConvertTo-Json -Depth 16 | Set-Content -Path $dest -Encoding UTF8
        $RestoredCount++
        continue
      }
    }
    $raw | Set-Content -Path $dest -Encoding UTF8
    $RestoredCount++
  }

  Write-Host "[3/3] Restore completed: $RestoredCount file(s) restored, $SkippedCount skipped (pre-restore backup at $PreRestoreBkp)."
} finally {
  if (Test-Path $StageDir) { Remove-Item -Recurse -Force $StageDir }
}
