import test from "node:test";
import assert from "node:assert/strict";
import { LocalStore, createDefaultActivityStore, migrateActivityStore, createDefaultConfigStore, migrateConfigStore } from "../mods/itcc/storage.js";

function makeMemoryCache() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, v),
  };
}

test("LocalStore updates cache only after writeFile succeeds and prevents retry clobber", async () => {
  const cache = makeMemoryCache();
  let diskContent = JSON.stringify({ ...createDefaultActivityStore(), events: [{ id: "e1" }] });

  const store = new LocalStore({
    baseDir: "/tmp/itcc-test",
    cache,
    readFile: async () => diskContent,
    writeFile: async (_p, text, expected) => {
      if (expected !== diskContent) {
        throw new Error("ETAG_MISMATCH");
      }
      diskContent = text;
    },
  });

  const loaded = await store.load("activity", migrateActivityStore);
  assert.equal(loaded.events.length, 1);

  // Simulate concurrent external write on disk
  const externalContent = JSON.stringify({ ...createDefaultActivityStore(), events: [{ id: "external" }] });
  diskContent = externalContent;

  const res = await store.save("activity", { ...loaded, events: [{ id: "stale-local" }] });
  assert.equal(res.ok, false);
  assert.equal(res.conflict, true);
  // External content on disk must NOT be clobbered
  assert.equal(diskContent, externalContent);
  // Cache must NOT be updated with unsaved local data
  const cached = JSON.parse(cache.getItem("itcc.activity.v1"));
  assert.deepEqual(cached.events, [{ id: "e1" }]);
});

test("LocalStore.load does not silently swallow non-ENOENT I/O errors", async () => {
  const store = new LocalStore({
    baseDir: "/tmp/itcc-test",
    readFile: async () => {
      const err = new Error("EACCES: permission denied");
      err.code = "EACCES";
      throw err;
    },
    writeFile: async () => {},
  });

  await assert.rejects(() => store.load("activity", migrateActivityStore), /EACCES/);

  const enoentStore = new LocalStore({
    baseDir: "/tmp/itcc-test",
    readFile: async () => {
      const err = new Error("ENOENT: no such file");
      err.code = "ENOENT";
      throw err;
    },
    writeFile: async () => {},
  });

  const fallback = await enoentStore.load("activity", migrateActivityStore);
  assert.deepEqual(fallback.events, []);
});

test("ITCC-013 — two LocalStore instances sharing snapshots Map save without expected=null conflict while still detecting external disk changes", async () => {
  const snapshots = new Map();
  const cache = makeMemoryCache();
  let diskContent = JSON.stringify({ ...createDefaultActivityStore(), events: [{ id: "e1" }] });
  let lastExpected = undefined;

  const io = {
    baseDir: "/tmp/itcc-test",
    cache,
    snapshots,
    readFile: async () => diskContent,
    writeFile: async (_p, text, expected) => {
      lastExpected = expected;
      if (expected !== diskContent) {
        throw new Error("ETAG_MISMATCH");
      }
      diskContent = text;
    },
  };

  const store1 = new LocalStore(io);
  const store2 = new LocalStore(io);

  const loaded = await store1.load("activity", migrateActivityStore);
  assert.equal(loaded.events.length, 1);

  // store2 saves using shared snapshot loaded by store1 -> no expected=null conflict
  const res1 = await store2.save("activity", { ...loaded, events: [{ id: "e1" }, { id: "e2" }] });
  assert.equal(res1.ok, true);
  assert.notEqual(lastExpected, null);

  // True external disk modification still triggers conflict=true
  diskContent = JSON.stringify({ ...createDefaultActivityStore(), events: [{ id: "external" }] });
  const res2 = await store2.save("activity", { ...loaded, events: [{ id: "stale" }] });
  assert.equal(res2.ok, false);
  assert.equal(res2.conflict, true);
});

test("ITCC-015 — fresh overlay without config snapshot loads before save and merges concurrent project team edits on conflict", async () => {
  const cache = makeMemoryCache();
  let diskContent = JSON.stringify({
    ...createDefaultConfigStore(),
    teamsByProject: {
      "project-a": { roles: [{ id: "a-leader" }] },
    },
  });

  const overlayStore = new LocalStore({
    baseDir: "/tmp/itcc-test",
    cache,
    readFile: async () => diskContent,
    writeFile: async (_p, text, expected) => {
      if (expected !== diskContent) {
        throw new Error("ETAG_MISMATCH");
      }
      diskContent = text;
    },
  });

  // 1. Fresh overlay has no "config" snapshot -> load first, merge target project, save succeeds
  assert.equal(overlayStore.snapshots.has("config"), false);
  const baseCfg = !overlayStore.snapshots.has("config")
    ? await overlayStore.load("config", migrateConfigStore)
    : createDefaultConfigStore();
  let nextCfg = {
    ...baseCfg,
    teamsByProject: {
      ...(baseCfg.teamsByProject ?? {}),
      "project-b": { roles: [{ id: "b-programmer" }] },
    },
  };

  // Simulate another workspace concurrently updating project-a on disk before overlayStore saves
  diskContent = JSON.stringify({
    ...createDefaultConfigStore(),
    teamsByProject: {
      "project-a": { roles: [{ id: "a-leader" }, { id: "a-qa" }] },
    },
  });

  let saved = await overlayStore.save("config", nextCfg);
  assert.equal(saved.ok, false);
  assert.equal(saved.conflict, true);

  // Conflict recovery: reload fresh, merge project-b onto freshCfg, retry save
  const freshCfg = await overlayStore.load("config", migrateConfigStore);
  const mergedCfg = {
    ...freshCfg,
    teamsByProject: {
      ...(freshCfg.teamsByProject ?? {}),
      "project-b": { roles: [{ id: "b-programmer" }] },
    },
  };
  saved = await overlayStore.save("config", mergedCfg);
  assert.equal(saved.ok, true);

  const persisted = JSON.parse(diskContent);
  assert.equal(persisted.teamsByProject["project-a"].roles.length, 2);
  assert.equal(persisted.teamsByProject["project-b"].roles.length, 1);
});
