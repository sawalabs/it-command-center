// Pure state & navigation helpers (unit-tested independently of GPUI).

import { NAV_ITEMS, DEFAULT_PROJECTS } from "./nav.js";
import { ROLE_ORDER } from "./roles.js";

export function normalizeNav(id) {
  if (id === "pull-requests") return "changes";
  if (id === "cicd") return "build-test";
  return NAV_ITEMS.some((item) => item.id === id) ? id : "kanban";
}

export function normalizeAgentTab(id, roles = null) {
  const validIds = Array.isArray(roles) && roles.length > 0
    ? roles.map((r) => r.id)
    : ROLE_ORDER;
  if (validIds.includes(id)) return id;
  // Backwards-compatible mapping from MVP 1 short IDs.
  const alias = {
    leader: "tech-leader",
    qa: "qa-reviewer",
    cicd: "cicd-engineer",
  };
  const mapped = alias[id];
  if (mapped && validIds.includes(mapped)) return mapped;
  return validIds[0] ?? "tech-leader";
}

export function cycleValue(list, current) {
  if (!Array.isArray(list) || list.length === 0) return current;
  const idx = list.indexOf(current);
  return list[(idx + 1) % list.length];
}

export function resolveProject(current, projectList = DEFAULT_PROJECTS) {
  const list = Array.isArray(projectList) && projectList.length > 0 ? projectList : DEFAULT_PROJECTS;
  const trimmed = typeof current === "string" ? current.trim() : "";
  if (trimmed) return trimmed;
  return list[0];
}

export function resolveBranch(current, branches = []) {
  if (current && typeof current === "string" && current.trim()) return current;
  return branches[0] ?? "no-repo";
}

export function commandToNav(cmd) {
  const map = {
    "nav-overview": "overview",
    "nav-workspaces": "workspaces",
    "nav-agents": "agents",
    "nav-kanban": "kanban",
    "nav-inbox": "inbox",
    "nav-approvals": "approvals",
    "nav-changes": "changes",
    "nav-prs": "changes",
    "nav-memory": "memory",
    "nav-build-test": "build-test",
    "nav-cicd": "build-test",
    "nav-settings": "settings",
  };
  return map[cmd] ?? null;
}
