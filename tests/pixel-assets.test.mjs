import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  AVAILABLE_AVATARS,
  computeAspectFitSize,
  resolveAvatarAssetPath,
  resolveThemeAssetPath,
  resolveStyleAssetPath,
} from "../mods/itcc/roles.js";

const ROOT = path.resolve(import.meta.dirname, "..");

test("Old icons are default and chalk style resolves to chalk pixel assets", () => {
  for (const name of ["tech-leader", "programmer", "qa-reviewer", "devops"]) {
    assert.ok(AVAILABLE_AVATARS.includes(name), `Missing ${name} in AVAILABLE_AVATARS`);
    const pOld = resolveAvatarAssetPath(name, { styleId: "classic-terminal" });
    const pChalk = resolveAvatarAssetPath(name, { styleId: "chalk" });
    const pChalk2x = resolveAvatarAssetPath(name, { styleId: "chalk", prefer2x: true });
    assert.equal(pOld, `mods/itcc/assets/shared/avatars/${name}.png`);
    assert.equal(pChalk, `mods/itcc/assets/styles/chalk/avatars/${name}.png`);
    assert.equal(pChalk2x, `mods/itcc/assets/styles/chalk/avatars-2x/${name}.png`);
    assert.ok(fs.existsSync(path.join(ROOT, pOld)), `Missing old asset: ${pOld}`);
    assert.ok(fs.existsSync(path.join(ROOT, pChalk)), `Missing chalk asset: ${pChalk}`);
    assert.ok(fs.existsSync(path.join(ROOT, pChalk2x)), `Missing chalk 2x asset: ${pChalk2x}`);
  }

  assert.ok(AVAILABLE_AVATARS.includes("headset-engineer"));
  const hs = resolveAvatarAssetPath("headset-engineer", { styleId: "chalk" });
  assert.equal(hs, "mods/itcc/assets/styles/chalk/avatars/headset-engineer.png");
  assert.ok(fs.existsSync(path.join(ROOT, hs)));

  for (const mascot of ["retro-computer", "programmer-laptop"]) {
    const pOld = resolveAvatarAssetPath(mascot, { styleId: "classic-terminal" });
    const pChalk = resolveAvatarAssetPath(mascot, { styleId: "chalk" });
    const pChalk2x = resolveAvatarAssetPath(mascot, { styleId: "chalk", prefer2x: true });
    assert.equal(pOld, `mods/itcc/assets/shared/mascots/${mascot}.png`);
    assert.equal(pChalk, `mods/itcc/assets/styles/chalk/mascots/${mascot}.png`);
    assert.equal(pChalk2x, `mods/itcc/assets/styles/chalk/mascots-2x/${mascot}.png`);
    assert.ok(fs.existsSync(path.join(ROOT, pOld)), `Missing old mascot: ${pOld}`);
    assert.ok(fs.existsSync(path.join(ROOT, pChalk)), `Missing chalk mascot: ${pChalk}`);
    assert.ok(fs.existsSync(path.join(ROOT, pChalk2x)), `Missing chalk 2x mascot: ${pChalk2x}`);
  }

  for (const themeId of ["slate-terminal", "darcula", "classic-chalkboard"]) {
    const pal = resolveThemeAssetPath(themeId, "palette");
    assert.ok(fs.existsSync(path.join(ROOT, pal)), `Missing theme palette: ${pal}`);
  }
  for (const bgKind of ["background", "background-hd", "background-source"]) {
    const bgPath = resolveThemeAssetPath("classic-chalkboard", bgKind);
    assert.ok(fs.existsSync(path.join(ROOT, bgPath)), `Missing classic-chalkboard bg: ${bgPath}`);
  }
  for (const decKind of ["texture", "stroke-h", "stroke-v", "divider", "corner-tl", "corner-tr", "corner-bl", "corner-br", "border"]) {
    const decPath = resolveStyleAssetPath("chalk", decKind);
    assert.ok(fs.existsSync(path.join(ROOT, decPath)), `Missing decoration: ${decPath}`);
  }
});

test("computeAspectFitSize preserves aspect ratio for chalk style", () => {
  const prog = computeAspectFitSize("programmer", 64, 64, "chalk");
  assert.equal(prog.w, 64);
  assert.ok(prog.h < prog.w, "programmer (58x45) should remain wider than tall");

  const retro = computeAspectFitSize("retro-computer", 96, 72, "chalk");
  assert.equal(retro.w, 96);
  assert.equal(retro.h, 71);

  const laptop = computeAspectFitSize("programmer-laptop", 116, 86, "chalk");
  assert.equal(laptop.w, 116);
  assert.equal(laptop.h, 85);

  const oldProg = computeAspectFitSize("programmer", 30, 30, "classic-terminal");
  assert.deepEqual(oldProg, { w: 30, h: 30 });
});
