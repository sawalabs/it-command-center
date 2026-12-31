import test from "node:test";
import assert from "node:assert/strict";
import {
  createDefaultPresetsStore,
  saveTeamAsPreset,
  previewPresetApplication,
  applyPresetToTeam,
  exportPresetJson,
  importPresetJson,
} from "../mods/itcc/preset-service.js";
import { createMinimalTeamTemplate } from "../mods/itcc/roles.js";

test("Starter presets exist and saveTeamAsPreset strips secrets, cwd, workspace prefix, and session IDs", () => {
  const store = createDefaultPresetsStore();
  assert.equal(store.presets.length >= 4, true);

  const team = {
    primary_coordinator_id: "scholar-tech-leader",
    roles: [
      {
        id: "scholar-tech-leader",
        name: "Tech Leader",
        provider: "agy",
        cwd: "D:\\herdr\\scholar",
        env: { API_KEY: "sk-secret-12345" },
        session_id: "t2h",
      },
      {
        id: "scholar-programmer",
        name: "Programmer",
        provider: "agy",
        cwd: "D:\\herdr\\scholar",
        env: { TOKEN: "ghp_secret" },
      },
    ],
  };

  const saved = saveTeamAsPreset(store, {
    name: "Scholar Custom",
    team,
    workspaceName: "scholar",
  });
  assert.equal(saved.ok, true);
  assert.equal(saved.preset.roles[0].roleKey, "tech-leader");
  assert.equal(saved.preset.roles[1].roleKey, "programmer");
  assert.equal("env" in saved.preset.roles[0], false);
  assert.equal("cwd" in saved.preset.roles[0], false);
  assert.equal("session_id" in saved.preset.roles[0], false);

  const json = exportPresetJson(saved.preset);
  assert.equal(json.includes("sk-secret"), false);
  const imported = importPresetJson(saved.store, json);
  assert.equal(imported.ok, true);
  assert.equal(imported.preset.roles.length, 2);
});

test("Workspace-aware preset application generates <workspace>-<agent-name> and avoids duplicates on reapply", () => {
  const store = createDefaultPresetsStore();
  const webPreset = store.presets.find((p) => p.preset_id === "preset-web-dev");

  const scholarTeam = createMinimalTeamTemplate("scholar");
  const preview = previewPresetApplication({
    preset: webPreset,
    targetTeam: scholarTeam,
    targetWorkspaceName: "scholar",
    availableProviders: ["agy"],
    availableSkills: [],
  });
  assert.equal(preview.ok, true);
  assert.equal(preview.toRetain.length + preview.toUpdate.length >= 1, true);
  assert.ok(preview.toAdd.some((x) => x.targetId === "scholar-frontend-developer"));

  const applied1 = applyPresetToTeam({
    preset: webPreset,
    targetTeam: scholarTeam,
    targetWorkspaceName: "scholar",
  });
  assert.equal(applied1.ok, true);
  assert.ok(applied1.team.roles.some((r) => r.id === "scholar-frontend-developer"));

  // Reapplying same preset must not create duplicate agents
  const applied2 = applyPresetToTeam({
    preset: webPreset,
    targetTeam: applied1.team,
    targetWorkspaceName: "scholar",
  });
  assert.equal(applied2.ok, true);
  assert.equal(applied2.added.length, 0);
  assert.equal(applied2.team.roles.length, applied1.team.roles.length);

  // Applying same preset to rclone-union uses rclone-union-<agent-name>
  const rcloneTeam = createMinimalTeamTemplate("rclone-union");
  const appliedRclone = applyPresetToTeam({
    preset: webPreset,
    targetTeam: rcloneTeam,
    targetWorkspaceName: "rclone-union",
  });
  assert.ok(appliedRclone.team.roles.some((r) => r.id === "rclone-union-frontend-developer"));
  assert.equal(appliedRclone.team.roles.some((r) => r.id.includes("scholar")), false);
});
