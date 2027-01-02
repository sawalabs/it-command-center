// MVP 5 — Real Git Repository, Branch, Diff, Worktree & Pull Request Adapter.
// Never fabricates Git state, commits, diffs, or external PRs.
// Protects dirty working directories and gates consequential Git operations on Approval Center.

import { redactSensitive } from "./security.js";
import { SCHEMA_VERSION } from "./storage.js";

export const GIT_CONSEQUENTIAL_OPS = new Set([
  "git_push",
  "pr_publish",
  "git_merge",
  "branch_delete",
]);

export function createDefaultGitStore() {
  return {
    schemaVersion: SCHEMA_VERSION,
    updatedAt: new Date().toISOString(),
    repoByProject: {},
    taskBranches: {}, // task_id -> { branch, worktree_path, repo_path, updated_at }
    prDrafts: [], // Local PR drafts prepared before explicit approval/publish
  };
}

export function migrateGitStore(raw) {
  const defaults = createDefaultGitStore();
  if (!raw || typeof raw !== "object") return defaults;
  return {
    schemaVersion: SCHEMA_VERSION,
    updatedAt: raw.updatedAt ?? defaults.updatedAt,
    repoByProject:
      raw.repoByProject && typeof raw.repoByProject === "object"
        ? { ...raw.repoByProject }
        : {},
    taskBranches:
      raw.taskBranches && typeof raw.taskBranches === "object"
        ? { ...raw.taskBranches }
        : {},
    prDrafts: Array.isArray(raw.prDrafts) ? raw.prDrafts : [],
  };
}

/**
 * Parses `git status --porcelain=v1` into staged, unstaged, untracked, and conflicted lists.
 */
export function parseGitStatusPorcelain(stdout = "") {
  const staged = [];
  const unstaged = [];
  const untracked = [];
  const conflicted = [];

  for (const rawLine of String(stdout ?? "").split(/\r?\n/)) {
    if (!rawLine || rawLine.length < 4) continue;
    const x = rawLine[0];
    const y = rawLine[1];
    const file = rawLine.slice(3).trim();
    if (!file) continue;

    if (x === "U" || y === "U" || (x === "A" && y === "A") || (x === "D" && y === "D")) {
      conflicted.push({ status: `${x}${y}`, path: file });
      continue;
    }
    if (x === "?" && y === "?") {
      untracked.push({ status: "??", path: file });
      continue;
    }
    if (x !== " " && x !== "?") {
      staged.push({ status: x, path: file });
    }
    if (y !== " " && y !== "?") {
      unstaged.push({ status: y, path: file });
    }
  }

  const totalChanged = staged.length + unstaged.length + untracked.length + conflicted.length;
  return {
    dirty: totalChanged > 0,
    hasConflicts: conflicted.length > 0,
    staged,
    unstaged,
    untracked,
    conflicted,
    totalChanged,
  };
}

/**
 * Parses `git worktree list --porcelain` output.
 */
export function parseGitWorktrees(stdout = "") {
  const blocks = String(stdout ?? "")
    .trim()
    .split(/\r?\n\r?\n/)
    .filter(Boolean);
  return blocks
    .map((block) => {
      const entry = { path: null, head: null, branch: null, bare: false, detached: false };
      for (const line of block.split(/\r?\n/)) {
        if (line.startsWith("worktree ")) entry.path = line.slice(9).trim();
        else if (line.startsWith("HEAD ")) entry.head = line.slice(5).trim();
        else if (line.startsWith("branch ")) entry.branch = line.slice(7).trim().replace(/^refs\/heads\//, "");
        else if (line === "bare") entry.bare = true;
        else if (line === "detached") entry.detached = true;
      }
      return entry;
    })
    .filter((w) => w.path);
}

/**
 * Parses `git log --format=%H%x1f%h%x1f%an%x1f%aI%x1f%s` output.
 */
export function parseGitLog(stdout = "") {
  return String(stdout ?? "")
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => {
      const [hash, shortHash, author, date, subject] = line.split("\x1f");
      return {
        hash: hash ?? "",
        short_hash: shortHash ?? "",
        author: author ?? "",
        date: date ?? "",
        subject: redactSensitive(subject ?? ""),
      };
    })
    .filter((c) => c.short_hash);
}

/**
 * Parses `git branch --format=%(HEAD)%09%(refname:short)%09%(upstream:short)` output.
 */
export function parseGitBranches(stdout = "") {
  return String(stdout ?? "")
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => {
      const [head, name, upstream] = line.split("\t");
      return {
        current: head === "*",
        name: (name ?? "").trim(),
        upstream: (upstream ?? "").trim() || null,
      };
    })
    .filter((b) => b.name);
}

/**
 * Inspects a real local Git repository using the provided `execFn`.
 * Returns an honest disconnected/error state when the folder is missing or not a Git repo.
 */
export async function inspectGitRepository(repoPath, execFn) {
  if (!repoPath || !execFn) {
    return {
      ok: false,
      isRepo: false,
      repoPath: repoPath ?? null,
      error: "No local repository path configured for this project.",
      branch: null,
      branches: [],
      status: parseGitStatusPorcelain(""),
      commits: [],
      worktrees: [],
      remotes: [],
      diffPreview: "",
    };
  }

  try {
    const top = await execFn("git", ["rev-parse", "--show-toplevel"], { cwd: repoPath, timeout: 5000 });
    if (!top || top.code !== 0) {
      return {
        ok: false,
        isRepo: false,
        repoPath,
        error: redactSensitive((top?.stderr || "Directory is not a Git repository.").trim()),
        branch: null,
        branches: [],
        status: parseGitStatusPorcelain(""),
        commits: [],
        worktrees: [],
        remotes: [],
        diffPreview: "",
      };
    }

    const rootPath = top.stdout.trim();
    const [branchRes, statusRes, logRes, branchesRes, wtRes, remRes, diffRes, numstatRes, fullDiffRes, stagedDiffRes] = await Promise.all([
      execFn("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd: rootPath, timeout: 5000 }),
      execFn("git", ["status", "--porcelain=v1"], { cwd: rootPath, timeout: 5000 }),
      execFn("git", ["log", "-n", "12", "--format=%H%x1f%h%x1f%an%x1f%aI%x1f%s"], { cwd: rootPath, timeout: 5000 }),
      execFn("git", ["branch", "--format=%(HEAD)%09%(refname:short)%09%(upstream:short)"], { cwd: rootPath, timeout: 5000 }),
      execFn("git", ["worktree", "list", "--porcelain"], { cwd: rootPath, timeout: 5000 }),
      execFn("git", ["remote", "-v"], { cwd: rootPath, timeout: 5000 }),
      execFn("git", ["diff", "--stat"], { cwd: rootPath, timeout: 5000 }),
      execFn("git", ["diff", "--numstat"], { cwd: rootPath, timeout: 5000 }),
      execFn("git", ["diff", "-U3"], { cwd: rootPath, timeout: 5000 }),
      execFn("git", ["diff", "--staged", "-U3"], { cwd: rootPath, timeout: 5000 }),
    ]);

    const branch = branchRes?.code === 0 ? branchRes.stdout.trim() : "DETACHED";
    const status = parseGitStatusPorcelain(statusRes?.stdout ?? "");
    const commits = logRes?.code === 0 ? parseGitLog(logRes.stdout) : [];
    const branches = branchesRes?.code === 0 ? parseGitBranches(branchesRes.stdout) : [];
    const worktrees = wtRes?.code === 0 ? parseGitWorktrees(wtRes.stdout) : [];
    const remotes = (remRes?.stdout ?? "")
      .split(/\r?\n/)
      .filter((l) => l.includes("(fetch)"))
      .map((l) => {
        const parts = l.trim().split(/\s+/);
        return { name: parts[0], url: redactSensitive(parts[1] ?? "") };
      });
    const diffPreview = redactSensitive((diffRes?.stdout ?? "").trim().slice(0, 2000));
    let combinedDiff = [fullDiffRes?.stdout ?? "", stagedDiffRes?.stdout ?? ""]
      .filter((s) => s.trim())
      .join("\n");
    let initialDiffSource = "working_tree";
    if (!combinedDiff.trim() && commits.length > 0) {
      const headRes = await execFn("git", ["show", "-n", "1", "--format=medium", "-U3", "HEAD"], { cwd: rootPath, timeout: 5000 });
      if (headRes?.code === 0 && headRes.stdout.trim()) {
        combinedDiff = headRes.stdout;
        initialDiffSource = "last_commit";
      }
    }
    const initialUnifiedDiff = redactSensitive(combinedDiff.slice(0, 12000));
    const fileStats = {};
    for (const line of String(numstatRes?.stdout ?? "").split(/\r?\n/)) {
      const parts = line.split("\t");
      if (parts.length >= 3) {
        const bin = parts[0] === "-" || parts[1] === "-";
        fileStats[parts[2].trim()] = {
          additions: bin ? 0 : Number.parseInt(parts[0], 10) || 0,
          deletions: bin ? 0 : Number.parseInt(parts[1], 10) || 0,
          binary: bin,
        };
      }
    }

    return {
      ok: true,
      isRepo: true,
      repoPath: rootPath,
      error: null,
      branch,
      branches,
      status,
      commits,
      worktrees,
      remotes,
      diffPreview,
      initialUnifiedDiff,
      initialDiffSource,
      fileStats,
    };
  } catch (err) {
    return {
      ok: false,
      isRepo: false,
      repoPath,
      error: redactSensitive(err?.message ?? String(err)),
      branch: null,
      branches: [],
      status: parseGitStatusPorcelain(""),
      commits: [],
      worktrees: [],
      remotes: [],
      diffPreview: "",
    };
  }
}

/**
 * Validates whether a Git branch switch or creation is safe (protects dirty working trees).
 */
export function guardDirtyWorkingTree(repoSnapshot, operation = "checkout") {
  if (!repoSnapshot?.isRepo) {
    return { allowed: false, reason: "No valid Git repository detected." };
  }
  if (repoSnapshot.status?.hasConflicts) {
    return {
      allowed: false,
      reason: `Repository has ${repoSnapshot.status.conflicted.length} unresolved merge conflict(s). Resolve conflicts before ${operation}.`,
    };
  }
  if (repoSnapshot.status?.dirty && operation === "checkout") {
    return {
      allowed: false,
      reason: `Working tree has ${repoSnapshot.status.totalChanged} uncommitted change(s). Commit, stash, or use a worktree before switching branches.`,
    };
  }
  return { allowed: true, reason: null };
}

/**
 * Validates that consequential Git operations (push, merge, PR publish) have an explicit approved record.
 */
export function guardConsequentialGitOperation(opType, approvalRecord = null) {
  if (!GIT_CONSEQUENTIAL_OPS.has(opType)) {
    return { allowed: true, reason: null };
  }
  if (!approvalRecord || approvalRecord.status !== "approved") {
    return {
      allowed: false,
      requiresApproval: true,
      reason: `Git operation "${opType}" requires explicit Product Owner approval in Approval Center before execution.`,
    };
  }
  return { allowed: true, requiresApproval: false, reason: null };
}

/**
 * Safe local branch creation (validates branch name and checks repo state).
 */
export async function createLocalBranch(repoPath, branchName, execFn) {
  const clean = String(branchName ?? "").trim();
  if (!clean || clean.startsWith("-") || !/^[A-Za-z0-9._/-]+$/.test(clean) || clean.includes("..")) {
    return { ok: false, error: `Invalid branch name "${clean}".` };
  }
  const snap = await inspectGitRepository(repoPath, execFn);
  const guard = guardDirtyWorkingTree(snap, "create-branch");
  if (!guard.allowed) return { ok: false, error: guard.reason };

  const res = await execFn("git", ["checkout", "-b", clean], { cwd: snap.repoPath, timeout: 8000 });
  if (!res || res.code !== 0) {
    return { ok: false, error: redactSensitive((res?.stderr || res?.stdout || "Failed to create branch.").trim()) };
  }
  return { ok: true, branch: clean };
}

/**
 * Safe local branch switch (refuses to overwrite dirty working directory).
 */
export async function switchLocalBranch(repoPath, branchName, execFn) {
  const clean = String(branchName ?? "").trim();
  if (!clean) return { ok: false, error: "Branch name is required." };
  const snap = await inspectGitRepository(repoPath, execFn);
  const guard = guardDirtyWorkingTree(snap, "checkout");
  if (!guard.allowed) return { ok: false, error: guard.reason };

  const res = await execFn("git", ["checkout", clean], { cwd: snap.repoPath, timeout: 8000 });
  if (!res || res.code !== 0) {
    return { ok: false, error: redactSensitive((res?.stderr || res?.stdout || "Failed to switch branch.").trim()) };
  }
  return { ok: true, branch: clean };
}

/**
 * Reads actual unified diff (capped to 12000 chars, redacted).
 * For untracked new files, reads file content via `readTextFileFn` and formats as unified `+` additions.
 */
export async function readRepoDiff(
  repoPath,
  execFn,
  { staged = false, untracked = false, file = null, readTextFileFn = null } = {},
) {
  if (!repoPath || !execFn) return { ok: false, diff: "", error: "No repository configured." };

  if (untracked && file && readTextFileFn) {
    try {
      const sep = repoPath.includes("\\") ? "\\" : "/";
      const cleanRel = file.replace(/^["']|["']$/g, "");
      const absPath = `${repoPath.replace(/[\\/]+$/, "")}${sep}${cleanRel.replace(/\//g, sep)}`;
      const content = await readTextFileFn(absPath);
      if (content !== null && content !== undefined) {
        const lines = String(content).split(/\r?\n/);
        const header = [
          `diff --git a/${cleanRel} b/${cleanRel}`,
          "new file",
          "--- /dev/null",
          `+++ b/${cleanRel}`,
          `@@ -0,0 +1,${lines.length} @@`,
        ];
        const body = lines.slice(0, 250).map((l) => `+${l}`);
        return {
          ok: true,
          diff: redactSensitive([...header, ...body].join("\n").slice(0, 12000)),
          error: null,
        };
      }
    } catch {
      // Fall through to git diff attempt below.
    }
  }

  // Full diff (no specific file): combine unstaged + staged, falling back to last commit HEAD when clean.
  if (!file && !staged) {
    try {
      const [unstagedRes, stagedRes] = await Promise.all([
        execFn("git", ["diff", "-U3"], { cwd: repoPath, timeout: 5000 }),
        execFn("git", ["diff", "--staged", "-U3"], { cwd: repoPath, timeout: 5000 }),
      ]);
      const combined = [unstagedRes?.stdout ?? "", stagedRes?.stdout ?? ""]
        .filter((s) => s.trim())
        .join("\n");
      if (combined.trim()) {
        return { ok: true, diff: redactSensitive(combined.slice(0, 12000)), source: "working_tree", error: null };
      }
      const headRes = await execFn("git", ["show", "-n", "1", "--format=medium", "-U3", "HEAD"], { cwd: repoPath, timeout: 5000 });
      if (headRes?.code === 0 && headRes.stdout.trim()) {
        return { ok: true, diff: redactSensitive(headRes.stdout.slice(0, 12000)), source: "last_commit", error: null };
      }
      return { ok: true, diff: "", source: "empty", error: null };
    } catch (err) {
      return { ok: false, diff: "", error: redactSensitive(err?.message ?? String(err)) };
    }
  }

  const args = ["diff", "-U3"];
  if (staged) args.push("--staged");
  if (file) args.push("--", file);
  try {
    const res = await execFn("git", args, { cwd: repoPath, timeout: 5000 });
    if (!res || res.code !== 0) {
      return { ok: false, diff: "", error: redactSensitive((res?.stderr || "git diff failed").trim()) };
    }
    return { ok: true, diff: redactSensitive(res.stdout.slice(0, 12000)), source: staged ? "staged" : "unstaged", error: null };
  } catch (err) {
    return { ok: false, diff: "", error: redactSensitive(err?.message ?? String(err)) };
  }
}

/**
 * Links a Kanban task to a Git branch / worktree in the Git store.
 */
export function associateTaskWithBranch(gitStore, taskId, { branch, worktree_path = null, repo_path = null }) {
  return {
    ...gitStore,
    taskBranches: {
      ...(gitStore.taskBranches ?? {}),
      [taskId]: {
        branch: String(branch),
        worktree_path: worktree_path ? String(worktree_path) : null,
        repo_path: repo_path ? String(repo_path) : null,
        updated_at: new Date().toISOString(),
      },
    },
  };
}

let draftSeq = 0;

/**
 * Prepares a local Pull Request draft from real repo state and optional task/QA context.
 * Does NOT publish or push to any external remote.
 */
export function createLocalPrDraft(gitStore, input) {
  draftSeq = (draftSeq + 1) % 10000;
  const draft = {
    draft_id: input.draft_id ?? `prd-${Date.now().toString(36)}-${String(draftSeq).padStart(4, "0")}`,
    project_id: String(input.project_id ?? "default"),
    task_id: input.task_id ? String(input.task_id) : null,
    title: redactSensitive(input.title ?? "Untitled Pull Request Draft"),
    description: redactSensitive(input.description ?? ""),
    source_branch: String(input.source_branch ?? ""),
    target_branch: String(input.target_branch ?? "main"),
    changed_files: Array.isArray(input.changed_files) ? [...input.changed_files] : [],
    diff_summary: redactSensitive(input.diff_summary ?? ""),
    qa_status: input.qa_status ?? "not_reviewed",
    status: "draft_local", // Only becomes "approval_requested" or "published" through Approval Center
    approval_id: input.approval_id ?? null,
    created_at: new Date().toISOString(),
  };

  return {
    draft,
    store: {
      ...gitStore,
      prDrafts: [draft, ...(gitStore.prDrafts ?? [])],
    },
  };
}

/**
 * Queries real GitHub Pull Requests via `gh pr list --json ...` when `gh` is installed and authenticated.
 * Never fabricates PRs when disconnected or unauthenticated.
 */
export async function fetchGitHubPullRequests(repoPath, execFn) {
  if (!repoPath || !execFn) {
    return { connected: false, provider: "github", status: "no_repo", prs: [], reason: "No repository configured." };
  }
  try {
    const auth = await execFn("gh", ["auth", "status"], { cwd: repoPath, timeout: 8000 });
    if (!auth || auth.code !== 0) {
      return {
        connected: false,
        provider: "github",
        status: "auth_required",
        prs: [],
        reason: "GitHub CLI (gh) is not authenticated. Run `gh auth login` to view live GitHub PRs.",
      };
    }

    const res = await execFn(
      "gh",
      [
        "pr",
        "list",
        "--limit",
        "15",
        "--json",
        "number,title,headRefName,baseRefName,state,isDraft,reviewDecision,url,updatedAt,statusCheckRollup",
      ],
      { cwd: repoPath, timeout: 10000 },
    );
    if (!res || res.code !== 0) {
      return {
        connected: false,
        provider: "github",
        status: "no_remote",
        prs: [],
        reason: redactSensitive((res?.stderr || "No GitHub remote found for this repository.").trim()),
      };
    }

    const parsed = JSON.parse(res.stdout || "[]");
    return {
      connected: true,
      provider: "github",
      status: "connected",
      prs: Array.isArray(parsed) ? parsed : [],
      reason: null,
    };
  } catch {
    return {
      connected: false,
      provider: "github",
      status: "unavailable",
      prs: [],
      reason: "GitHub CLI (`gh`) is not installed on PATH. Local PR drafts remain available.",
    };
  }
}
