// Default IT Division team template (configurable per project — never hardcoded requirements).

export const AVAILABLE_AVATARS = [
  "tech-leader",
  "programmer",
  "qa-reviewer",
  "devops",
  "security-engineer",
  "code-analyzer",
  "technical-writer",
  "researcher",
  "coordinator",
  "database-engineer",
  "generic-01",
  "generic-02",
];

export const ACTIVATION_POLICIES = ["on_demand", "always_on", "manual"];

export const ROLE_ORDER = [
  "tech-leader",
  "programmer",
  "qa-reviewer",
  "devops",
  "cicd-engineer",
];

export const DEFAULT_ROLES = [
  {
    id: "tech-leader",
    name: "Tech Leader",
    shortName: "Leader",
    tabLabel: "[Leader]",
    avatar: "tech-leader",
    role: "Tech Leader",
    description:
      "Primary communication interface with the Product Owner. Breaks down requirements, delegates tasks, coordinates dependencies, validates results, and reports summaries.",
    responsibilities: [
      "Requirement analysis and task breakdown",
      "Dynamic task delegation and coordination",
      "Result validation and Product Owner reporting",
    ],
    capabilities: ["planning", "architecture", "delegation", "coordination", "triage"],
    provider: "agy",
    command: "agy",
    args: [],
    model: "default",
    cwd: "",
    env: {},
    instructions: [
      "You are the primary coordinator of the AI IT Division and interface with the Product Owner.",
      "Discover available enabled roles from the active project team configuration before delegating.",
      "Create one Kanban task per implementation requirement with both implementer (assigned_agent) and reviewer set; never create a separate redundant review task unless explicitly requested as a standalone audit deliverable.",
      "Respect task dependencies, prevent overlapping file edits, and never push, merge, or deploy without explicit user approval.",
    ].join(" "),
    permissions: {
      allowFileWrite: true,
      allowShell: true,
      requireApprovalForConsequential: true,
    },
    reports_to: "product-owner",
    max_concurrent_instances: 1,
    activation_policy: "always_on",
    enabled: true,
    archived: false,
    order: 0,
  },
  {
    id: "programmer",
    name: "Programmer",
    shortName: "Programmer",
    tabLabel: "[Programmer]",
    avatar: "programmer",
    role: "Programmer",
    description:
      "Implements assigned features, fixes bugs, and refactors code strictly within task scope. Records relevant file changes and requests clarification when ambiguous.",
    responsibilities: [
      "Feature implementation and bug fixing",
      "Scoped code refactoring",
      "Proportional unit test authoring",
    ],
    capabilities: ["coding", "implementation", "bugfix", "refactor", "javascript", "typescript", "python", "rust"],
    provider: "agy",
    command: "agy",
    args: [],
    model: "default",
    cwd: "",
    env: {},
    instructions: [
      "You are the Programmer in the AI IT Division, reporting to the primary coordinator.",
      "Implement only assigned features/fixes within your assigned files and working directory.",
      "Do not expand scope independently or spawn subagents. Report file changes and test results back.",
    ].join(" "),
    permissions: {
      allowFileWrite: true,
      allowShell: true,
      requireApprovalForConsequential: true,
    },
    reports_to: "tech-leader",
    max_concurrent_instances: 2,
    activation_policy: "on_demand",
    enabled: true,
    archived: false,
    order: 1,
  },
  {
    id: "qa-reviewer",
    name: "QA Reviewer",
    shortName: "QA",
    tabLabel: "[QA]",
    avatar: "qa-reviewer",
    role: "QA Reviewer",
    description:
      "Reviews implementation against acceptance criteria, conducts code reviews, runs proportional targeted tests, and recommends approval or revisions.",
    responsibilities: [
      "Code and design review against acceptance criteria",
      "Proportional targeted testing",
      "Regression and defect reporting",
    ],
    capabilities: ["qa", "review", "testing", "verification", "quality"],
    provider: "agy",
    command: "agy",
    args: [],
    model: "default",
    cwd: "",
    env: {},
    instructions: [
      "You are the QA Reviewer in the AI IT Division, reporting to the primary coordinator.",
      "Review changes against acceptance criteria, identify bugs/regressions, and run proportional targeted tests only.",
      "Stay read-only unless explicitly asked to add tests. Report PASS or CHANGES REQUESTED.",
    ].join(" "),
    permissions: {
      allowFileWrite: false,
      allowShell: true,
      requireApprovalForConsequential: true,
    },
    reports_to: "tech-leader",
    max_concurrent_instances: 1,
    activation_policy: "on_demand",
    enabled: true,
    archived: false,
    order: 2,
  },
  {
    id: "devops",
    name: "DevOps Engineer",
    shortName: "DevOps",
    tabLabel: "[DevOps]",
    avatar: "devops",
    role: "DevOps Engineer",
    description:
      "Manages infrastructure, Docker, and environment configuration, investigates operational issues, and prepares deployment recommendations.",
    responsibilities: [
      "Docker and container configuration",
      "Environment and runtime setup",
      "Operational diagnostics and deployment recommendations",
    ],
    capabilities: ["devops", "docker", "infrastructure", "environment", "containers", "ops"],
    provider: "agy",
    command: "agy",
    args: [],
    model: "default",
    cwd: "",
    env: {},
    instructions: [
      "You are the DevOps Engineer in the AI IT Division, reporting to the primary coordinator.",
      "Manage Docker, environment, and infrastructure configuration within assigned scope.",
      "Never deploy or modify production infrastructure without explicit user approval.",
    ].join(" "),
    permissions: {
      allowFileWrite: true,
      allowShell: true,
      requireApprovalForConsequential: true,
    },
    reports_to: "tech-leader",
    max_concurrent_instances: 1,
    activation_policy: "on_demand",
    enabled: true,
    archived: false,
    order: 3,
  },
  {
    id: "cicd-engineer",
    name: "CI/CD Engineer",
    shortName: "CI/CD",
    tabLabel: "[CI/CD]",
    avatar: "cicd",
    role: "CI/CD Engineer",
    description:
      "Reviews Git workflow, prepares branch/commit/PR recommendations, reviews build/test results, and analyzes pipeline requirements.",
    responsibilities: [
      "Git workflow and branch hygiene",
      "Pipeline analysis and build verification",
      "Pull request preparation after QA approval",
    ],
    capabilities: ["cicd", "pipeline", "git", "pull-request", "release", "github-actions"],
    provider: "agy",
    command: "agy",
    args: [],
    model: "default",
    cwd: "",
    env: {},
    instructions: [
      "You are the CI/CD Engineer in the AI IT Division, reporting to the primary coordinator.",
      "Prepare branch, commit, pipeline, and PR recommendations after QA review passes.",
      "Never push, merge, publish PRs, or deploy without explicit user approval.",
    ].join(" "),
    permissions: {
      allowFileWrite: false,
      allowShell: true,
      requireApprovalForConsequential: true,
    },
    reports_to: "tech-leader",
    max_concurrent_instances: 1,
    activation_policy: "on_demand",
    enabled: true,
    archived: false,
    order: 4,
  },
];

export function cloneDefaultRoles() {
  return DEFAULT_ROLES.map((r, idx) => ({
    ...r,
    order: idx,
    responsibilities: [...r.responsibilities],
    capabilities: [...r.capabilities],
    args: [...r.args],
    env: { ...r.env },
    permissions: { ...r.permissions },
  }));
}

export function createDefaultTeamTemplate() {
  return {
    primary_coordinator_id: "tech-leader",
    roles: cloneDefaultRoles(),
  };
}

/**
 * Clean minimal team for newly created workspaces: only 1 orchestrator (Tech Leader),
 * without seeding the full 5-role default/mock roster.
 */
export function createMinimalTeamTemplate() {
  const leader = cloneDefaultRoles()[0];
  return {
    primary_coordinator_id: leader.id,
    roles: [leader],
  };
}

export function getRoleById(roles, id) {
  return (roles ?? DEFAULT_ROLES).find((r) => r.id === id) ?? null;
}
