// MVP 5 — Real CI/CD & DevOps Monitoring Adapter.
// Queries GitHub Actions via `gh run list` when connected, inspects local workflow/Docker
// config files honestly, and NEVER fabricates successful pipeline runs when disconnected.

import { redactSensitive } from "./security.js";

/**
 * Fetches real GitHub Actions workflow runs when `gh` is installed, authenticated,
 * and the repository has a GitHub remote. Otherwise returns an honest disconnected state.
 */
export async function fetchGitHubWorkflowRuns(repoPath, execFn) {
  if (!repoPath || !execFn) {
    return {
      connected: false,
      provider: "github-actions",
      status: "no_repo",
      runs: [],
      reason: "No local Git repository configured for this project.",
    };
  }

  try {
    const auth = await execFn("gh", ["auth", "status"], { cwd: repoPath, timeout: 8000 });
    if (!auth || auth.code !== 0) {
      return {
        connected: false,
        provider: "github-actions",
        status: "auth_required",
        runs: [],
        reason: "GitHub CLI (`gh`) is not authenticated. Connect `gh auth login` to monitor live CI/CD runs.",
      };
    }

    const res = await execFn(
      "gh",
      [
        "run",
        "list",
        "--limit",
        "15",
        "--json",
        "databaseId,name,displayTitle,headBranch,headSha,status,conclusion,createdAt,updatedAt,url,event",
      ],
      { cwd: repoPath, timeout: 10000 },
    );
    if (!res || res.code !== 0) {
      return {
        connected: false,
        provider: "github-actions",
        status: "no_remote",
        runs: [],
        reason: redactSensitive((res?.stderr || "No GitHub remote or workflows accessible.").trim()),
      };
    }

    const parsed = JSON.parse(res.stdout || "[]");
    const runs = (Array.isArray(parsed) ? parsed : []).map((r) => ({
      run_id: String(r.databaseId ?? ""),
      name: redactSensitive(r.name ?? r.displayTitle ?? "workflow"),
      title: redactSensitive(r.displayTitle ?? ""),
      branch: r.headBranch ?? "",
      commit_sha: String(r.headSha ?? "").slice(0, 7),
      status: r.status ?? "unknown",
      conclusion: r.conclusion ?? null,
      event: r.event ?? "",
      created_at: r.createdAt ?? null,
      updated_at: r.updatedAt ?? null,
      url: r.url ?? null,
    }));

    return {
      connected: true,
      provider: "github-actions",
      status: "connected",
      runs,
      reason: null,
    };
  } catch {
    return {
      connected: false,
      provider: "github-actions",
      status: "unavailable",
      runs: [],
      reason: "GitHub CLI (`gh`) is not installed on PATH. Live remote CI/CD monitoring is unavailable.",
    };
  }
}

/**
 * Inspects local repository infrastructure/CI files (`.github/workflows`, `Dockerfile`, `docker-compose*`)
 * using safe read-only `git ls-files` so DevOps readiness reflects actual files on disk.
 */
export async function inspectLocalInfraReadiness(repoPath, execFn) {
  if (!repoPath || !execFn) {
    return {
      ok: false,
      workflows: [],
      dockerFiles: [],
      testFiles: [],
      readinessSummary: "No repository configured.",
    };
  }
  try {
    const res = await execFn("git", ["ls-files"], { cwd: repoPath, timeout: 5000 });
    if (!res || res.code !== 0) {
      return {
        ok: false,
        workflows: [],
        dockerFiles: [],
        testFiles: [],
        readinessSummary: "Unable to list repository files.",
      };
    }
    const files = String(res.stdout ?? "")
      .split(/\r?\n/)
      .map((f) => f.trim())
      .filter(Boolean);

    const workflows = files.filter((f) => /^\.github\/workflows\/.+\.ya?ml$/i.test(f));
    const dockerFiles = files.filter((f) => /(^|\/)(Dockerfile|docker-compose\.ya?ml|compose\.ya?ml)$/i.test(f));
    const testFiles = files.filter((f) => /(^|\/)tests?\/|\.(test|spec)\.[cm]?[jt]sx?$/i.test(f));

    return {
      ok: true,
      workflows,
      dockerFiles,
      testFiles,
      readinessSummary: `${workflows.length} workflow(s) • ${dockerFiles.length} Docker config(s) • ${testFiles.length} test file(s)`,
    };
  } catch {
    return {
      ok: false,
      workflows: [],
      dockerFiles: [],
      testFiles: [],
      readinessSummary: "Infrastructure inspection failed.",
    };
  }
}
