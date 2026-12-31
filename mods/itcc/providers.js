// Coding agent provider adapters, capability discovery, and executable validation.

export const PROVIDERS = [
  {
    id: "agy",
    label: "Antigravity CLI",
    defaultCommand: "agy",
    defaultArgs: [],
    modelFlag: null,
    interactivePromptFlag: "-i",
    suggestedModels: ["default"],
    notes: "Interactive Antigravity CLI with native OSC 7501 status reporting.",
  },
  {
    id: "claude",
    label: "Claude Code",
    defaultCommand: "claude",
    defaultArgs: [],
    modelFlag: "--model",
    suggestedModels: ["default", "sonnet", "opus", "haiku"],
    notes: "Anthropic Claude Code CLI.",
  },
  {
    id: "codex",
    label: "OpenAI Codex CLI",
    defaultCommand: "codex",
    defaultArgs: ["--no-daemon"],
    modelFlag: "--model",
    suggestedModels: ["default", "o3", "o4-mini", "gpt-5"],
    notes: "Runs with --no-daemon as required by herdr-core (hc).",
  },
  {
    id: "gemini",
    label: "Gemini CLI",
    defaultCommand: "gemini",
    defaultArgs: [],
    modelFlag: "--model",
    suggestedModels: ["default", "gemini-2.5-pro", "gemini-2.5-flash"],
    notes: "Google Gemini CLI.",
  },
  {
    id: "opencode",
    label: "OpenCode",
    defaultCommand: "opencode",
    defaultArgs: [],
    modelFlag: "--model",
    suggestedModels: ["default"],
    notes: "OpenCode interactive terminal agent.",
  },
  {
    id: "custom",
    label: "Custom CLI",
    defaultCommand: "",
    defaultArgs: [],
    modelFlag: null,
    suggestedModels: ["default"],
    notes: "User-supplied executable and arguments.",
  },
];

export const PROVIDER_CAPABILITY_MATRIX = {
  agy: {
    provider: "agy",
    label: "Antigravity CLI",
    permissionDetection: "osc_7501_and_terminal",
    exactCommandExtraction: "terminal_text_best_effort",
    programmaticApproval: false,
    programmaticRejection: false,
    resolutionDetection: "osc_7501_and_terminal",
    terminalFocusing: true,
    notes: "Uses OSC 7501 'blocked' status + interactive terminal prompt; requires native terminal focus.",
  },
  claude: {
    provider: "claude",
    label: "Claude Code",
    permissionDetection: "terminal_text",
    exactCommandExtraction: "terminal_text_best_effort",
    programmaticApproval: false,
    programmaticRejection: false,
    resolutionDetection: "terminal_text",
    terminalFocusing: true,
    notes: "Interactive TUI permission prompt; no Herdr programmatic approval RPC.",
  },
  codex: {
    provider: "codex",
    label: "OpenAI Codex CLI",
    permissionDetection: "terminal_text",
    exactCommandExtraction: "terminal_text_best_effort",
    programmaticApproval: false,
    programmaticRejection: false,
    resolutionDetection: "terminal_text",
    terminalFocusing: true,
    notes: "Interactive terminal prompt (--no-daemon); no programmatic approval RPC.",
  },
  gemini: {
    provider: "gemini",
    label: "Gemini CLI",
    permissionDetection: "terminal_text",
    exactCommandExtraction: "terminal_text_best_effort",
    programmaticApproval: false,
    programmaticRejection: false,
    resolutionDetection: "terminal_text",
    terminalFocusing: true,
    notes: "Interactive terminal prompt; no programmatic approval RPC.",
  },
  opencode: {
    provider: "opencode",
    label: "OpenCode",
    permissionDetection: "terminal_text",
    exactCommandExtraction: "terminal_text_best_effort",
    programmaticApproval: false,
    programmaticRejection: false,
    resolutionDetection: "terminal_text",
    terminalFocusing: true,
    notes: "Interactive terminal prompt; no programmatic approval RPC.",
  },
  custom: {
    provider: "custom",
    label: "Custom CLI",
    permissionDetection: "terminal_text",
    exactCommandExtraction: "terminal_text_best_effort",
    programmaticApproval: false,
    programmaticRejection: false,
    resolutionDetection: "terminal_text",
    terminalFocusing: true,
    notes: "User-supplied CLI; terminal-based fallback only.",
  },
  itcc_internal: {
    provider: "itcc_internal",
    label: "ITCC Platform",
    permissionDetection: "native_store",
    exactCommandExtraction: "exact",
    programmaticApproval: true,
    programmaticRejection: true,
    resolutionDetection: "direct",
    terminalFocusing: false,
    notes: "Platform workflow, task acceptance, security, and recovery approvals managed directly by ITCC.",
  },
};

export function getProviderCapabilities(providerId) {
  return PROVIDER_CAPABILITY_MATRIX[providerId] ?? PROVIDER_CAPABILITY_MATRIX.custom;
}

export function getProvider(id) {
  return PROVIDERS.find((p) => p.id === id) ?? PROVIDERS[PROVIDERS.length - 1];
}

/**
 * Builds the validated argv array for launching a configured agent.
 * Ensures provider-required flags (like codex --no-daemon) are always present.
 */
export function buildLaunchArgv(cfg) {
  const provider = getProvider(cfg.provider);
  const cmd = (cfg.command || provider.defaultCommand || "").trim();
  if (!cmd) {
    return { ok: false, error: "No executable command configured for this role.", argv: [] };
  }

  const userArgs = Array.isArray(cfg.args)
    ? cfg.args.map((a) => String(a)).filter((a) => a.length > 0)
    : [];

  const argv = [cmd];

  // Enforce required default provider args (e.g., codex --no-daemon).
  for (const req of provider.defaultArgs) {
    if (!userArgs.includes(req)) argv.push(req);
  }

  // Append model flag when configured and supported by provider.
  if (
    provider.modelFlag &&
    cfg.model &&
    cfg.model !== "default" &&
    !userArgs.includes(provider.modelFlag)
  ) {
    argv.push(provider.modelFlag, String(cfg.model));
  }

  argv.push(...userArgs);
  return { ok: true, argv };
}

/**
 * Checks whether an executable exists on PATH using platform-appropriate lookup.
 * Accepts an injected `execFn(cmd, args)` so it works in Herdr and in Node tests.
 */
export async function checkExecutableAvailable(command, execFn, platform = "windows") {
  const cmd = (command ?? "").trim();
  if (!cmd) return { available: false, path: null, reason: "Empty command." };
  if (!execFn) return { available: false, path: null, reason: "No exec adapter available." };

  const lookupCmd = platform === "windows" ? "where.exe" : "which";
  try {
    const res = await execFn(lookupCmd, [cmd], { timeout: 5000 });
    if (res && res.code === 0 && res.stdout && res.stdout.trim()) {
      const firstLine = res.stdout.trim().split(/\r?\n/)[0].trim();
      return { available: true, path: firstLine, reason: null };
    }
    return {
      available: false,
      path: null,
      reason: `Executable "${cmd}" was not found on PATH.`,
    };
  } catch (err) {
    return {
      available: false,
      path: null,
      reason: `Unable to verify "${cmd}": ${err?.message ?? String(err)}`,
    };
  }
}

/**
 * Probes all built-in providers and returns a map of { [providerId]: { available, path, reason } }.
 */
export async function probeInstalledProviders(execFn, platform = "windows") {
  const results = {};
  for (const p of PROVIDERS) {
    if (!p.defaultCommand) {
      results[p.id] = { available: true, path: null, reason: "Custom command validated at launch." };
      continue;
    }
    results[p.id] = await checkExecutableAvailable(p.defaultCommand, execFn, platform);
  }
  return results;
}
