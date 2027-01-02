// MVP 11 — System Resource & Hardware Monitoring Service.
// Collects real available metrics; marks unsupported metrics explicitly as Unavailable.
// Never terminates processes, alters hardware settings, or shuts down the host automatically.

export function createUnavailableMetric(name, unit = "") {
  return {
    name,
    available: false,
    value: null,
    unit,
    display: "Unavailable",
    source: "not_supported",
    sampled_at: new Date().toISOString(),
  };
}

export function evaluateResourceThresholds(snapshot, thresholds = {}, prevState = {}) {
  const cpuLimit = thresholds.cpu_pct ?? 92;
  const ramLimit = thresholds.ram_pct ?? 90;
  const diskLimit = thresholds.disk_pct ?? 95;
  const sustainedRequired = thresholds.sustained_samples ?? 3;

  const cpuHigh = Boolean(snapshot?.cpu?.available && snapshot.cpu.value >= cpuLimit);
  const ramHigh = Boolean(snapshot?.ram?.available && snapshot.ram.value >= ramLimit);
  const diskHigh = Boolean(snapshot?.disk?.available && snapshot.disk.value >= diskLimit);

  const cpuCount = cpuHigh ? (prevState.cpuCount ?? 0) + 1 : 0;
  const ramCount = ramHigh ? (prevState.ramCount ?? 0) + 1 : 0;
  const diskCount = diskHigh ? (prevState.diskCount ?? 0) + 1 : 0;

  const alerts = [];
  if (cpuCount >= sustainedRequired) {
    alerts.push({
      metric: "cpu",
      severity: "high",
      message: `Sustained CPU utilization ${snapshot.cpu.value}% (>= ${cpuLimit}% for ${cpuCount} samples).`,
    });
  }
  if (ramCount >= sustainedRequired) {
    alerts.push({
      metric: "ram",
      severity: "high",
      message: `Sustained RAM utilization ${snapshot.ram.value}% (>= ${ramLimit}% for ${ramCount} samples).`,
    });
  }
  if (diskCount >= 1) {
    alerts.push({
      metric: "disk",
      severity: "critical",
      message: `Disk utilization critical: ${snapshot.disk.value}% (>= ${diskLimit}%).`,
    });
  }

  return {
    alerts,
    exceeded: alerts.length > 0,
    shouldDeferScheduler: Boolean(thresholds.defer_scheduler_on_exceeded && alerts.length > 0),
    breachState: { cpuCount, ramCount, diskCount },
  };
}

export async function collectSystemMetrics(execFn, platform = "windows") {
  const now = new Date().toISOString();
  const unavailableSnap = {
    sampled_at: now,
    cpu: createUnavailableMetric("CPU", "%"),
    ram: createUnavailableMetric("RAM", "%"),
    disk: createUnavailableMetric("Disk", "%"),
    diskIo: createUnavailableMetric("Disk I/O", "MB/s"),
    gpu: createUnavailableMetric("GPU", "%"),
    temperature: createUnavailableMetric("Temperature", "C"),
  };

  if (!execFn) return unavailableSnap;

  if (platform === "windows") {
    const ps = [
      "$ErrorActionPreference='SilentlyContinue'",
      "$cpu = (Get-CimInstance Win32_Processor | Measure-Object -Property LoadPercentage -Average).Average",
      "$os = Get-CimInstance Win32_OperatingSystem",
      "$ramPct = if($os.TotalVisibleMemorySize -gt 0){ [math]::Round((($os.TotalVisibleMemorySize - $os.FreePhysicalMemory) / $os.TotalVisibleMemorySize) * 100, 1) } else { $null }",
      "$sysDrive = Get-CimInstance Win32_LogicalDisk -Filter \"DeviceID='C:'\"",
      "$diskPct = if($sysDrive.Size -gt 0){ [math]::Round((($sysDrive.Size - $sysDrive.FreeSpace) / $sysDrive.Size) * 100, 1) } else { $null }",
      "[pscustomobject]@{ cpu=$cpu; ramPct=$ramPct; diskPct=$diskPct } | ConvertTo-Json -Compress",
    ].join("\n");

    for (const shell of ["pwsh", "powershell"]) {
      try {
        const res = await execFn(shell, ["-NoProfile", "-NonInteractive", "-Command", ps], { timeout: 6000 });
        if (res?.code !== 0 || !res.stdout) continue;
        const parsed = JSON.parse(res.stdout.trim());
        return {
          sampled_at: now,
          cpu: Number.isFinite(parsed.cpu)
            ? { name: "CPU", available: true, value: Math.round(parsed.cpu), unit: "%", display: `${Math.round(parsed.cpu)}%`, source: "Win32_Processor", sampled_at: now }
            : unavailableSnap.cpu,
          ram: Number.isFinite(parsed.ramPct)
            ? { name: "RAM", available: true, value: parsed.ramPct, unit: "%", display: `${parsed.ramPct}%`, source: "Win32_OperatingSystem", sampled_at: now }
            : unavailableSnap.ram,
          disk: Number.isFinite(parsed.diskPct)
            ? { name: "Disk", available: true, value: parsed.diskPct, unit: "%", display: `${parsed.diskPct}%`, source: "Win32_LogicalDisk(C:)", sampled_at: now }
            : unavailableSnap.disk,
          diskIo: unavailableSnap.diskIo,
          gpu: unavailableSnap.gpu,
          temperature: unavailableSnap.temperature,
        };
      } catch {
        // Try next shell fallback
      }
    }
    return unavailableSnap;
  }

  return unavailableSnap;
}
