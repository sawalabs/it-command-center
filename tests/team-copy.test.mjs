import test from "node:test";
import assert from "node:assert/strict";
import { buildWorkspaceScopedRoleId, copyRoleFromWorkspace } from "../mods/itcc/team-service.js";
import { createMinimalTeamTemplate } from "../mods/itcc/roles.js";

test("Workspace role copy generates <workspace>-<id> and resets cwd", () => {
  const targetTeam = createMinimalTeamTemplate();
  const sourceRole = {
    id: "programmer",
    name: "Programmer",
    shortName: "Programmer",
    tabLabel: "[Programmer]",
    avatar: "programmer",
    role: "Programmer",
    description: "Implements scoped tasks",
    responsibilities: ["Coding"],
    capabilities: ["javascript"],
    provider: "agy",
    command: "agy",
    args: [],
    model: "default",
    cwd: "D:\\OtherProject",
    env: {},
    instructions: "Stay scoped.",
    permissions: { allowFileWrite: true, allowShell: true, requireApprovalForConsequential: true },
    reports_to: "other-leader",
    max_concurrent_instances: 2,
    activation_policy: "on_demand",
  };

  const id1 = buildWorkspaceScopedRoleId("Herdr Core", sourceRole.id, targetTeam.roles);
  assert.equal(id1, "herdr-core-programmer");

  const res1 = copyRoleFromWorkspace(targetTeam, sourceRole, "Herdr Core");
  assert.equal(res1.ok, true);
  assert.equal(res1.role.id, "herdr-core-programmer");
  assert.equal(res1.role.cwd, "");
  assert.equal(res1.role.reports_to, "tech-leader");
  assert.equal(res1.role.avatar, "programmer");

  const res2 = copyRoleFromWorkspace(res1.team, sourceRole, "Herdr Core");
  assert.equal(res2.ok, true);
  assert.equal(res2.role.id, "herdr-core-programmer-2");
});
