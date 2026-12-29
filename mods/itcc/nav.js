// Production navigation items (MVP 6.1 local-first structure) and default workspace names.
// Separated from mock.js so production UI has zero dependency on mock fixtures.

export const NAV_ITEMS = [
  { id: "overview", label: "Overview" },
  { id: "workspaces", label: "Workspaces" },
  { id: "agents", label: "Agents" },
  { id: "kanban", label: "Kanban" },
  { id: "inbox", label: "Inbox" },
  { id: "approvals", label: "Approvals" },
  { id: "changes", label: "Changes" },
  { id: "memory", label: "Memory" },
  { id: "build-test", label: "Build & Test" },
  { id: "settings", label: "Settings" },
];

export const DEFAULT_PROJECTS = [
  "Rclone Union",
  "Herdr Core",
  "Sync Daemon",
];
