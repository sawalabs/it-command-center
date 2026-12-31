// Production navigation items (MVP 6.1 local-first structure) and default workspace names.
// Separated from mock.js so production UI has zero dependency on mock fixtures.

export const NAV_ITEMS = [
  { id: "overview", label: "Overview" },
  { id: "agents", label: "Agents" },
  { id: "kanban", label: "Kanban" },
  { id: "inbox", label: "Inbox" },
  { id: "approvals", label: "Approvals" },
  { id: "scratchpad", label: "Scratchpad" },
  { id: "deliverables", label: "Deliverables" },
  { id: "workflows", label: "Workflows" },
  { id: "code-intel", label: "Code Intel" },
  { id: "security", label: "Security" },
  { id: "health", label: "Health" },
  { id: "analytics", label: "Analytics" },
  { id: "memory", label: "Memory" },
  { id: "skills", label: "Skills" },
  { id: "settings", label: "Settings" },
];

export const DEFAULT_PROJECTS = [
  "Rclone Union",
  "Herdr Core",
  "Sync Daemon",
];
