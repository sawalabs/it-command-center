import test from "node:test";
import assert from "node:assert/strict";
import {
  TEXT_SIZE_PRESETS,
  TEXT_SIZE_ORDER,
  getTextScale,
  computeScaledFontSize,
} from "../mods/itcc/roles.js";

test("Text size presets define Small 90%, Medium 100%, Large 120%", () => {
  assert.deepEqual(TEXT_SIZE_ORDER, ["small", "medium", "large"]);
  assert.equal(getTextScale("small"), 0.9);
  assert.equal(getTextScale("medium"), 1.0);
  assert.equal(getTextScale("large"), 1.2);
  assert.equal(getTextScale("unknown"), 1.0);
});

test("computeScaledFontSize preserves Medium exactly and scales Small/Large accurately", () => {
  assert.equal(computeScaledFontSize(12, "medium", 13), 12);
  assert.equal(computeScaledFontSize(11.5, "medium", 13), 11.5);
  assert.equal(computeScaledFontSize(10, "small", 13), 9);
  assert.equal(computeScaledFontSize(12, "small", 13), 10.8);
  assert.equal(computeScaledFontSize(12, "large", 13), 14.4);
  assert.equal(computeScaledFontSize(13, "large", 13), 15.6);
});
