import test from "node:test";
import assert from "node:assert/strict";
import {
  buildWorkspaceScopedRoleId,
  copyRoleFromWorkspace,
  setPrimaryCoordinator,
  deleteRolePermanentlyInTeam,
} from "../mods/itcc/team-service.js";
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

test("setPrimaryCoordinator and deleteRolePermanentlyInTeam keep reports_to synced to active coordinator", () => {
  const baseTeam = createMinimalTeamTemplate();
  const leadCopy = copyRoleFromWorkspace(
    baseTeam,
    { ...baseTeam.roles[0], id: "custom-lead", name: "Tech Leader" },
    "KTP Reader",
  );
  assert.equal(leadCopy.ok, true);

  const workerCopy = copyRoleFromWorkspace(
    leadCopy.team,
    {
      id: "android-dev",
      name: "Android Developer",
      provider: "custom",
      command: "omp",
      reports_to: "tech-leader",
    },
    "KTP Reader",
  );
  assert.equal(workerCopy.ok, true);

  const promoted = setPrimaryCoordinator(workerCopy.team, leadCopy.role.id);
  assert.equal(promoted.ok, true);
  assert.equal(promoted.team.primary_coordinator_id, leadCopy.role.id);
  assert.equal(
    promoted.team.roles.find((r) => r.id === leadCopy.role.id)?.reports_to,
    "product-owner",
  );
  assert.equal(
    promoted.team.roles.find((r) => r.id === workerCopy.role.id)?.reports_to,
    leadCopy.role.id,
  );

  const deletedOld = deleteRolePermanentlyInTeam(promoted.team, "tech-leader");
  assert.equal(deletedOld.ok, true);
  assert.equal(deletedOld.team.primary_coordinator_id, leadCopy.role.id);

  // Deleting the active coordinator falls back and re-syncs remaining roles.
  const deletedNewLead = deleteRolePermanentlyInTeam(deletedOld.team, leadCopy.role.id);
  assert.equal(deletedNewLead.ok, true);
  assert.equal(deletedNewLead.team.primary_coordinator_id, workerCopy.role.id);
  assert.equal(
    deletedNewLead.team.roles.find((r) => r.id === workerCopy.role.id)?.reports_to,
    "product-owner",
  );
});
