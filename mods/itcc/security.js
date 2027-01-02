// Security, sensitive data redaction, config validation, and human-approval policy.

export const SENSITIVE_PATTERNS = [
  // OpenAI / Anthropic / Stripe / generic sk- keys
  /\bsk-[A-Za-z0-9_-]{12,}\b/g,
  // Google API keys
  /\bAIza[0-9A-Za-z_-]{20,}\b/g,
  // GitHub tokens
  /\bgh[pousr]_[A-Za-z0-9_]{20,}\b/g,
  // Slack tokens
  /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/g,
  // AWS access key IDs
  /\bAKIA[0-9A-Z]{16}\b/g,
  // Bearer / Basic Authorization headers
  /(Authorization\s*:\s*(?:Bearer|Basic)\s+)[^\s"']+/gi,
  /(Bearer\s+)[A-Za-z0-9._~+/=-]{12,}/gi,
  // Cookie / Set-Cookie headers
  /((?:Set-)?Cookie\s*:\s*)[^\r\n]+/gi,
  // Key-value secrets (password=, token=, api_key=, secret=, cookie=)
  /((?:api[_-]?key|access[_-]?token|auth[_-]?token|password|passwd|secret|private[_-]?key|session[_-]?cookie|cookie)\s*[:=]\s*["']?)[^\s"',;}{]+/gi,
  // PEM private key blocks
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
];

const SENSITIVE_ENV_KEY_RX = /(KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|AUTH|COOKIE|PRIVATE)/i;

export function redactSensitive(value) {
  if (value === null || value === undefined) return "";
  let text = String(value);
  for (const rx of SENSITIVE_PATTERNS) {
    text = text.replace(rx, (match, prefix) => {
      if (prefix && typeof prefix === "string") return `${prefix}[REDACTED]`;
      return "[REDACTED]";
    });
  }
  return text;
}

export function redactObject(obj, ancestors = new Set()) {
  if (obj === null || obj === undefined) return obj;
  if (typeof obj === "string") return redactSensitive(obj);
  if (typeof obj !== "object") return obj;
  const seen = ancestors instanceof Set ? ancestors : new Set();
  if (seen.has(obj)) return "[Circular]";
  seen.add(obj);
  try {
    if (Array.isArray(obj)) {
      return obj.map((item) => redactObject(item, seen));
    }
    const out = {};
    for (const [k, v] of Object.entries(obj)) {
      if (SENSITIVE_ENV_KEY_RX.test(k) && typeof v === "string" && v.length > 0 && !isEnvReference(v)) {
        out[k] = "[REDACTED]";
      } else {
        out[k] = redactObject(v, seen);
      }
    }
    return out;
  } finally {
    seen.delete(obj);
  }
}

export function isEnvReference(val) {
  return typeof val === "string" && /^\$(?:\{[A-Z0-9_]+\}|[A-Z0-9_]+)$/.test(val.trim());
}

/**
 * Strips plaintext secrets from persisted env maps.
 * Env var references (e.g. "$OPENAI_API_KEY") and non-sensitive settings are allowed.
 */
export function sanitizeEnvForPersistence(envMap) {
  if (!envMap || typeof envMap !== "object" || Array.isArray(envMap)) return {};
  const clean = {};
  for (const [key, rawVal] of Object.entries(envMap)) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    const val = String(rawVal ?? "").trim();
    if (SENSITIVE_ENV_KEY_RX.test(key)) {
      if (isEnvReference(val)) {
        clean[key] = val;
      }
      // Plaintext secret values for sensitive keys are intentionally dropped.
      continue;
    }
    clean[key] = redactSensitive(val);
  }
  return clean;
}

export const CONSEQUENTIAL_ACTIONS = new Set([
  "destructive_file_op",
  "credential_disclosure",
  "dependency_install",
  "git_push",
  "pr_publish",
  "git_merge",
  "production_deploy",
  "infrastructure_change",
  "permission_escalation",
]);

export function requiresHumanApproval(actionType) {
  return CONSEQUENTIAL_ACTIONS.has(actionType);
}

export function validateAgentConfig(cfg) {
  const errors = [];
  if (!cfg || typeof cfg !== "object") {
    return { valid: false, errors: ["Configuration must be an object."] };
  }
  if (!cfg.id || !/^[a-z0-9-]+$/.test(cfg.id)) {
    errors.push("Invalid role id.");
  }
  if (!cfg.name || typeof cfg.name !== "string" || !cfg.name.trim()) {
    errors.push("Agent name is required.");
  }
  if (!cfg.command || typeof cfg.command !== "string" || !cfg.command.trim()) {
    errors.push("Executable command is required.");
  } else if (/[;&|`$<>]/.test(cfg.command)) {
    errors.push("Executable command must not contain shell metacharacters.");
  }
  if (cfg.args !== undefined && !Array.isArray(cfg.args)) {
    errors.push("Command arguments must be an array of strings.");
  }
  if (cfg.env !== undefined && (typeof cfg.env !== "object" || Array.isArray(cfg.env))) {
    errors.push("Environment configuration must be a key/value object.");
  }
  if (cfg.enabled !== undefined && typeof cfg.enabled !== "boolean") {
    errors.push("Enabled flag must be boolean.");
  }
  return { valid: errors.length === 0, errors };
}
