// MVP 2.1 — Evidence Collector: parses real Herdr terminal output, Git diffs, and
// structured agent reports into Work History, Conversation History, and Execution History.
// Never fabricates tool calls, file changes, or test results.

import { redactSensitive } from "./security.js";
import { EVIDENCE_TYPES } from "./activity.js";

/**
 * Parses a structured ITCC agent report tag, e.g.:
 *   [ITCC RESULT_REPORT | task:hello-01 | status:completed | files:hello.txt | tests:none | blockers:none] Created hello.txt
 * Also parses plain `<hc from="t11 programmer">SELESAI: ...</hc>` reports honestly as `agent_reported`.
 */
export function parseStructuredReport(rawText) {
  const text = redactSensitive(rawText ?? "").trim();
  if (!text) return null;

  const tagMatch = text.match(
    /^\[ITCC\s+(RESULT_REPORT|PROGRESS_UPDATE|BLOCKER_REPORT|CLARIFICATION_REQUEST|COMPLETION_REPORT)\s*\|([^\]]+)\]\s*(.*)$/i,
  );
  if (tagMatch) {
    const reportType = tagMatch[1].toUpperCase();
    const metaRaw = tagMatch[2];
    const body = tagMatch[3].trim();
    const fields = {};
    for (const part of metaRaw.split("|")) {
      const idx = part.indexOf(":");
      if (idx > 0) {
        const k = part.slice(0, idx).trim().toLowerCase();
        const v = part.slice(idx + 1).trim();
        fields[k] = v;
      }
    }

    const files =
      fields.files && fields.files.toLowerCase() !== "none"
        ? fields.files
            .split(",")
            .map((p) => p.trim())
            .filter(Boolean)
            .map((p) => ({
              path: p,
              change_type: "modified",
              evidence_type: EVIDENCE_TYPES.AGENT_REPORTED,
            }))
        : [];

    const testResults =
      fields.tests && fields.tests.toLowerCase() !== "none"
        ? [
            {
              kind: "test",
              status: /fail|error/i.test(fields.tests) ? "failed" : "passed",
              summary: fields.tests,
              evidence_type: EVIDENCE_TYPES.AGENT_REPORTED,
            },
          ]
        : [];

    const blockers =
      fields.blockers && fields.blockers.toLowerCase() !== "none"
        ? [{ description: fields.blockers, resolved: false }]
        : reportType === "BLOCKER_REPORT" && body
          ? [{ description: body, resolved: false }]
          : [];

    return {
      reportType,
      task_id: fields.task ?? null,
      status:
        fields.status ??
        (reportType === "RESULT_REPORT" || reportType === "COMPLETION_REPORT"
          ? "completed"
          : reportType === "BLOCKER_REPORT"
            ? "blocked"
            : "in_progress"),
      summary: body || null,
      final_result:
        reportType === "RESULT_REPORT" || reportType === "COMPLETION_REPORT"
          ? body || null
          : null,
      files_changed: files,
      test_review_results: testResults,
      blockers,
      evidence_type: EVIDENCE_TYPES.AGENT_REPORTED,
    };
  }

  // Plain hc report fallback: <hc from="t11 programmer">...</hc>
  const hcMatch = text.match(/<hc\s+from="([^"]+)">([\s\S]*?)<\/hc>/i);
  if (hcMatch) {
    const body = hcMatch[2].trim();
    return {
      reportType: "RESULT_REPORT",
      from: hcMatch[1],
      task_id: null,
      status: /selesai|completed|done/i.test(body) ? "completed" : "in_progress",
      summary: body,
      final_result: /selesai|completed|done/i.test(body) ? body : null,
      files_changed: [],
      test_review_results: [],
      blockers: /error|fail|blocked|kendala/i.test(body)
        ? [{ description: body, resolved: false }]
        : [],
      evidence_type: EVIDENCE_TYPES.AGENT_REPORTED,
    };
  }

  return null;
}

/**
 * Extracts verified, redacted observations from `hc read` terminal output without
 * persisting raw terminal scrollback or fabricating unverified details.
 * Recognizes Antigravity CLI, Claude Code, Codex, and generic command/error markers.
 */
export function parseTerminalEvidence({
  screenText,
  agentId,
  sessionId,
  taskId = null,
  projectId = "default",
}) {
  const text = redactSensitive(screenText ?? "");
  const lines = text.split(/\r?\n/);

  const actions = [];
  const executions = [];
  const conversations = [];
  const filesChanged = [];
  const blockers = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    // Delegated task / hc message received on screen
    const hcMsg = line.match(/^>?\s*<hc\s+from="([^"]+)">(.+?)(?:<\/hc>)?$/);
    if (hcMsg) {
      conversations.push({
        project_id: projectId,
        agent_id: agentId,
        session_id: sessionId,
        task_id: taskId,
        kind: "task_delegation",
        sender: hcMsg[1],
        recipient: agentId,
        content: hcMsg[2].replace(/<\/hc>$/, "").trim(),
        delivery_status: "received",
        evidence_type: EVIDENCE_TYPES.VERIFIED_RUNTIME,
        source_reference: `hc:${sessionId}`,
      });
      continue;
    }

    // Edited / created file markers (e.g., "● Edited 1 file (hello.txt)")
    const editedMatch = line.match(/^[●•]\s*(?:Edited|Created|Wrote)\s+\d+\s+files?\s*\(([^)]+)\)/i);
    if (editedMatch) {
      const names = editedMatch[1]
        .split(",")
        .map((s) => s.trim())
        .filter((s) => s && !/^\+\d+$/.test(s));
      for (const file of names) {
        filesChanged.push({
          path: file,
          change_type: /created/i.test(line) ? "created" : "modified",
          evidence_type: EVIDENCE_TYPES.VERIFIED_RUNTIME,
        });
        executions.push({
          project_id: projectId,
          agent_id: agentId,
          session_id: sessionId,
          task_id: taskId,
          kind: "file_change",
          summary: `File modified: ${file}`,
          status: "ok",
          source_reference: `hc:${sessionId}`,
          evidence_type: EVIDENCE_TYPES.VERIFIED_RUNTIME,
        });
      }
      actions.push({
        kind: "file_change",
        description: line.replace(/^[●•]\s*/, ""),
        evidence_type: EVIDENCE_TYPES.VERIFIED_RUNTIME,
        source_reference: `hc:${sessionId}`,
      });
      continue;
    }

    // Command execution markers (e.g., "● Ran 2 commands (...)" or "● Ran (...)")
    const ranMatch = line.match(/^[●•]\s*Ran\s+(.*)$/i);
    if (ranMatch) {
      const cmdSummary = ranMatch[1].trim();
      const failed = /\bfailed\b/i.test(cmdSummary);
      executions.push({
        project_id: projectId,
        agent_id: agentId,
        session_id: sessionId,
        task_id: taskId,
        kind: "command",
        summary: `Ran ${cmdSummary}`,
        status: failed ? "error" : "ok",
        source_reference: `hc:${sessionId}`,
        evidence_type: EVIDENCE_TYPES.VERIFIED_RUNTIME,
      });
      actions.push({
        kind: "command",
        description: `Ran ${cmdSummary}`,
        evidence_type: EVIDENCE_TYPES.VERIFIED_RUNTIME,
        source_reference: `hc:${sessionId}`,
      });
      continue;
    }

    // Warning / error lines (e.g., "⚠ This service has been disabled...")
    if (line.startsWith("⚠") || /^Error:/i.test(line)) {
      const cleanErr = line.replace(/^⚠\s*/, "");
      executions.push({
        project_id: projectId,
        agent_id: agentId,
        session_id: sessionId,
        task_id: taskId,
        kind: "error",
        summary: cleanErr,
        status: "error",
        source_reference: `hc:${sessionId}`,
        evidence_type: EVIDENCE_TYPES.VERIFIED_RUNTIME,
      });
      blockers.push({ description: cleanErr, resolved: false });
    }
  }

  return { actions, executions, conversations, filesChanged, blockers };
}

/**
 * Collects verified file changes from Git (`git status --porcelain`) when cwd is a Git repo.
 * Gracefully reports `{ isGitRepo: false, files: [] }` for non-Git folders.
 */
export async function collectGitFileEvidence(cwd, execFn) {
  if (!cwd || !execFn) return { isGitRepo: false, files: [] };
  try {
    const res = await execFn("git", ["status", "--porcelain"], { cwd, timeout: 5000 });
    if (!res || res.code !== 0) return { isGitRepo: false, files: [] };

    const files = [];
    for (const raw of (res.stdout ?? "").split(/\r?\n/)) {
      if (!raw || raw.length < 4) continue;
      const code = raw.slice(0, 2);
      const filePath = raw.slice(3).trim();
      if (!filePath) continue;
      const changeType = code.includes("?") || code.includes("A")
        ? "created"
        : code.includes("D")
          ? "deleted"
          : "modified";
      files.push({
        path: filePath,
        change_type: changeType,
        evidence_type: EVIDENCE_TYPES.VERIFIED_RUNTIME,
      });
    }
    return { isGitRepo: true, files };
  } catch {
    return { isGitRepo: false, files: [] };
  }
}

/**
 * Collects live evidence from an active Herdr session (`hc read`) + Git working tree.
 */
export async function collectSessionEvidence({
  agentId,
  sessionId,
  cwd = null,
  taskId = null,
  projectId = "default",
  hcFn,
  execFn,
}) {
  let screenText = "";
  let readOk = false;
  if (sessionId && hcFn) {
    try {
      const res = await hcFn(["read", "--lines", "120", sessionId]);
      if (res && res.code === 0) {
        screenText = res.stdout ?? "";
        readOk = true;
      }
    } catch {
      readOk = false;
    }
  }

  const parsed = parseTerminalEvidence({
    screenText,
    agentId,
    sessionId,
    taskId,
    projectId,
  });

  const gitInfo = await collectGitFileEvidence(cwd, execFn);
  const allFiles = [...parsed.filesChanged, ...gitInfo.files];

  return {
    readOk,
    isGitRepo: gitInfo.isGitRepo,
    actions: parsed.actions,
    executions: parsed.executions,
    conversations: parsed.conversations,
    filesChanged: allFiles,
    blockers: parsed.blockers,
  };
}
