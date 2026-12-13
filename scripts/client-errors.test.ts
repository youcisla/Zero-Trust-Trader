import assert from "node:assert";
import test from "node:test";
import {
  isChunkLoadError,
  shouldAutoReload,
  RELOAD_GUARD_WINDOW_MS,
} from "../src/lib/client-errors";

test("stale-deploy chunk failures are recognised across browsers", () => {
  const cases: unknown[] = [
    Object.assign(new Error("Loading chunk 123 failed."), { name: "ChunkLoadError" }),
    new Error("Failed to fetch dynamically imported module: https://example.com/_next/static/chunks/x.js"),
    new Error("error loading dynamically imported module"),
    new Error("Importing a module script failed."),
    { name: "ChunkLoadError", message: "Loading CSS chunk 9 failed" },
  ];
  for (const c of cases) assert.equal(isChunkLoadError(c), true, String(c));
});

test("ordinary errors are not treated as chunk failures", () => {
  for (const c of [new Error("boom"), null, undefined, "", { message: "network down" }]) {
    assert.equal(isChunkLoadError(c), false, String(c));
  }
});

test("auto-reload happens once, then the error page shows instead of looping", () => {
  const err = Object.assign(new Error("Loading chunk 1 failed"), { name: "ChunkLoadError" });
  const now = 1_000_000;
  assert.equal(shouldAutoReload(err, null, now), true);
  assert.equal(shouldAutoReload(err, now - 1_000, now), false);
  assert.equal(shouldAutoReload(err, now - RELOAD_GUARD_WINDOW_MS - 1, now), true);
  assert.equal(shouldAutoReload(new Error("boom"), null, now), false);
});
