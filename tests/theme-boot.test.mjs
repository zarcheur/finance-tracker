import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
import {runInNewContext} from "node:vm";

const boot = readFileSync(new URL("../app/static/js/theme-boot.js", import.meta.url), "utf8");

function start(stored, dataset = {}, owner = null) {
  const window = {};
  const document = {documentElement: {dataset}};
  runInNewContext(boot, {
    document, window, localStorage: {getItem: key => key === "ft.appearance.owner" ? owner : stored},
    matchMedia: () => ({matches: true}),
  });
  return window.ftTheme;
}

test("Time of day uses the local 06:00 and 18:00 boundaries", () => {
  const {resolveMode} = start(null);
  for (const [hour, minute, theme] of [
    [5, 59, "dark"], [6, 0, "light"], [17, 59, "light"], [18, 0, "dark"],
  ]) {
    assert.equal(resolveMode("time", new Date(2026, 11, 13, hour, minute)), theme);
  }
});

test("Explicit modes and device preference", () => {
  const {resolveMode} = start(null);
  assert.equal(resolveMode("system"), "dark");
  assert.equal(resolveMode("light"), "light");
  assert.equal(resolveMode("dark"), "dark");
});

test("Invalid or unavailable settings default to Warm and Time of day", () => {
  for (const value of [null, "{", '{"skin":"sage","mode":"invalid"}']) {
    const {initial} = start(value);
    assert.equal(initial.skin, "warm");
    assert.equal(initial.mode, "time");
  }
});

test("Signed-in theme applies before rendering and ignores another owner's cache", () => {
  const stored = JSON.stringify({skin:"sage",mode:"dark"});
  const shared = JSON.stringify({skin:"classic",mode:"system"});
  const root = {scope:"alice", shared};
  start(stored, root, "alice");
  assert.equal(root.skin, "classic");
  assert.equal(root.theme, "dark");
  const other = start(stored, {scope:"bob"}, "alice");
  assert.equal(other.initial.skin, "warm");
  assert.equal(other.initial.mode, "time");
});
