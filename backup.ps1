<#
.SYNOPSIS
  Creates a portable, secret-free backup ZIP of Herdr IT Command Center user data.
.DESCRIPTION
  Exports workspaces, components, teams, tasks, work history, conversations, notifications,
  approvals, memory, skills, learning history, build/test configs, and preferences while
  stripping credentials, API keys, tokens, and machine-specific live session references.
#>
[CmdletBinding()]
param(
  [string]$HerdrHome = "",
  [string]$OutFile = ""
)

$ErrorActionPreference = "Stop"
if ([string]::IsNullOrWhiteSpace($HerdrHome)) {
  if (-not [string]::IsNullOrWhiteSpace($env:HERDR_APP_HOME)) {
    $HerdrHome = $env:HERDR_APP_HOME
  } else {
    $HerdrHome = Join-Path $HOME ".config\herdr-app"
  }
}

$DataDir = Join-Path $HerdrHome "data\itcc"
if (-not (Test-Path $DataDir)) {
  throw "ITCC data directory not found at '$DataDir'."
}

if ([string]::IsNullOrWhiteSpace($OutFile)) {
  $Stamp = Get-Date -Format "yyyyMMdd-HHmmss"
  $OutFile = Join-Path (Get-Location).Path "itcc-backup-$Stamp.zip"
}
$OutDir = Split-Path -Parent $OutFile
if ($OutDir -and -not (Test-Path $OutDir)) {
  New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
}

function Sanitize-Text([string]$s) {
  if ([string]::IsNullOrEmpty($s)) { return $s }
  $r = $s -replace '(?i)(api[_-]?key|token|secret|password|bearer)\s*[:=]\s*[^\s,;"]+', '$1=[REDACTED]'
  $r = $r -replace 'sk-[A-Za-z0-9_\-]{12,}', '[REDACTED]'
  $r = $r -replace 'gh[pousr]_[A-Za-z0-9_]{12,}', '[REDACTED]'
  return $r
}

function Sanitize-Node($node) {
  if ($null -eq $node) { return $null }
  if ($node -is [string]) { return (Sanitize-Text $node) }
  if ($node -is [System.Collections.IEnumerable] -and -not ($node -is [System.Collections.IDictionary])) {
    $arr = @()
    foreach ($item in $node) { $arr += ,(Sanitize-Node $item) }
    return ,$arr
  }
  if ($node -is [PSCustomObject] -or $node -is [System.Collections.IDictionary]) {
    $out = [ordered]@{}
    $props = if ($node -is [System.Collections.IDictionary]) {
      $node.Keys | ForEach-Object { [pscustomobject]@{ Name = $_; Value = $node[$_] } }
    } else {
      $node.PSObject.Properties
    }
    foreach ($p in $props) {
      $k = [string]$p.Name
      if ($k -match '^(apiKey|api_key|oauthToken|oauth_token|password|secret|credentials|sessionId|session_id|liveSession)$') {
        $out[$k] = $null
      } elseif ($k -eq "env" -and $p.Value) {
        $envOut = [ordered]@{}
        foreach ($ep in $p.Value.PSObject.Properties) {
          if ($ep.Name -match '(?i)(KEY|TOKEN|SECRET|PASS|AUTH|CREDENTIAL|COOKIE)') {
            $envOut[$ep.Name] = "[REDACTED]"
          } else {
            $envOut[$ep.Name] = Sanitize-Text ([string]$ep.Value)
          }
        }
        $out[$k] = $envOut
      } else {
        $out[$k] = Sanitize-Node $p.Value
      }
    }
    return $out
  }
  return $node
}

$ExportNames = @(
  "workspaces.v1.json", "tasks.v1.json", "worklog.v1.json", "messages.v1.json",
  "notifications.v1.json", "approvals.v1.json", "memory.v1.json", "skills.v1.json",
  "learning.v1.json", "changes.v1.json", "build-test.v1.json", "config.v1.json",
  "activity.v1.json", "git-state.v1.json", "install-meta.v1.json"
)

$StageDir = Join-Path ([System.IO.Path]::GetTempPath()) ("itcc-bkp-" + [guid]::NewGuid().ToString("N").Substring(0, 8))
$DataStage = Join-Path $StageDir "data"
New-Item -ItemType Directory -Force -Path $DataStage | Out-Null

$ManifestFiles = [ordered]@{}
try {
  foreach ($name in $ExportNames) {
    $src = Join-Path $DataDir $name
    if (Test-Path $src) {
      $parsed = Get-Content $src -Raw | ConvertFrom-Json
      $clean = Sanitize-Node $parsed
      $dest = Join-Path $DataStage $name
      $clean | ConvertTo-Json -Depth 16 | Set-Content -Path $dest -Encoding UTF8
      $ManifestFiles[$name] = (Get-FileHash -Path $dest -Algorithm SHA256).Hash
    }
  }

  $Manifest = [ordered]@{
    schemaVersion = 1
    createdAt     = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")
    files         = $ManifestFiles
    redacted      = $true
  }
  $Manifest | ConvertTo-Json -Depth 6 | Set-Content -Path (Join-Path $StageDir "backup-manifest.json") -Encoding UTF8

  if (Test-Path $OutFile) { Remove-Item -Force $OutFile }
  Compress-Archive -Path (Join-Path $StageDir "*") -DestinationPath $OutFile -Force
  Write-Host "Backup created ($($ManifestFiles.Count) stores, secrets & live sessions stripped): $OutFile"
} finally {
  if (Test-Path $StageDir) { Remove-Item -Recurse -Force $StageDir }
}
