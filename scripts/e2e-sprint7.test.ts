// Sprint 7 slice — TEST-02 / UX-24: unit tests for the zero-dep browser
// harness spec (scripts/e2e-lib.mjs). The browser run itself is
// scripts/e2e.mjs (needs Chromium + a running app; not part of npm test).
// These tests pin the spec's safety properties so a later edit cannot
// quietly turn a skipped/manual state into an automated production run,
// drop a canonical label from a journey, or claim axe-lite is axe-core.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
// @ts-expect-error -- plain .mjs harness lib, same precedent as generate-sbom.mjs
import {
  AI_ENDPOINTS, AXE_LITE_SOURCE, DEFAULT_VIEWPORT_IDS, JOURNEYS, LABELS,
  VIEWPORTS, checkPageText, compareManifests, guardRun, planJourneys,
  pngInfo, screenshotName,
} from "./e2e-lib.mjs";

type Journey = { id: string; state: string; path: string; expectText: string[]; forbidText: string[]; run?: boolean };
const root = new URL("../", import.meta.url);
const read = (rel: string) => readFileSync(new URL(rel, root), "utf8");

test("TEST-02: journey spec covers guest, error, api-down, connected, manual states", () => {
  const states = new Set(JOURNEYS.map((j: Journey) => j.state));
  for (const s of ["guest", "expired-or-error", "guest+api-error",
    "connected-real", "connected-demo", "connected-real+kill-switch-on"])
    assert.ok(states.has(s), `missing journey state: ${s}`);
  const ids = JOURNEYS.map((j: Journey) => j.id);
  assert.equal(new Set(ids).size, ids.length, "journey ids unique");
  for (const j of JOURNEYS) assert.ok(j.path.startsWith("/"), `${j.id} path internal`);
});

test("TEST-02: connected journeys require a fixture session; kill-switch is manual-only", () => {
  const guest = planJourneys({ hasCookies: false });
  for (const j of guest.filter((j: Journey) => j.state.startsWith("connected")))
    assert.equal(j.run, false, `${j.id} must skip without a fixture session`);
  const withCookies = planJourneys({ hasCookies: true });
  assert.ok(withCookies.find((j: Journey) => j.id === "connected-real-portfolio").run);
  // Even with cookies, the mutating kill-switch state never automates.
  assert.equal(withCookies.find((j: Journey) => j.id === "kill-switch-on-risk").run, false);
});

test("TEST-02: safety guard refuses cookies / AI endpoints off localhost", () => {
  assert.equal(guardRun({ base: "http://localhost:3000", hasCookies: true, allowAiEndpoints: true }), null);
  assert.match(guardRun({ base: "https://youcisla-trade-bot.vercel.app", hasCookies: true, allowAiEndpoints: false }), /non-local/);
  assert.match(guardRun({ base: "https://youcisla-trade-bot.vercel.app", hasCookies: false, allowAiEndpoints: true }), /AI spend/);
  assert.equal(guardRun({ base: "https://youcisla-trade-bot.vercel.app", hasCookies: false, allowAiEndpoints: false }), null);
  assert.ok(guardRun({ base: "ftp://x", hasCookies: false, allowAiEndpoints: false }));
  assert.deepEqual(AI_ENDPOINTS, ["/api/decision", "/api/scan"]);
});

test("TEST-02: app-page journeys assert canonical labels; login errors forbid raw codes", () => {
  const byId = Object.fromEntries(JOURNEYS.map((j: Journey) => [j.id, j]));
  assert.ok(byId["connected-real-portfolio"].expectText.includes(LABELS.real));
  assert.ok(byId["connected-demo-portfolio"].expectText.includes(LABELS.demo));
  assert.ok(byId["guest-home"].expectText.includes(LABELS.paper));
  // Every connect-error code in source has a journey or a documented gap:
  // the two photographed codes must forbid the raw code reaching the user.
  const codes = [...read("src/components/connect-errors.ts").matchAll(/^\s{2}(\w+):/gm)].map((m) => m[1]);
  assert.ok(codes.length >= 6, "connect error codes found in source");
  for (const j of JOURNEYS.filter((j: Journey) => j.id.startsWith("login-error")))
    for (const code of j.forbidText) assert.ok(codes.includes(code), `${code} is a real code`);
});

test("TEST-02: checkPageText catches missing labels, raw codes, overclaims", () => {
  const j = { expectText: [LABELS.paper], forbidText: ["invalid_state"] };
  assert.deepEqual(checkPageText(j, `x ${LABELS.paper} y`), []);
  assert.equal(checkPageText(j, "nothing").length, 1);
  assert.ok(checkPageText(j, `${LABELS.paper} invalid_state`).some((f: string) => f.includes("forbidden")));
  assert.ok(checkPageText({ expectText: [] }, "guaranteed profit").some((f: string) => f.includes("overclaim")));
});

test("UX-24: viewports span 360..1920; defaults are mobile + desktop", () => {
  assert.deepEqual(VIEWPORTS.map((v: { width: number }) => v.width), [360, 768, 1280, 1920]);
  assert.deepEqual(DEFAULT_VIEWPORT_IDS, ["mobile-360", "desktop-1280"]);
  assert.equal(screenshotName("guest-home", "mobile-360"), "guest-home--mobile-360.png");
});

test("visual: pngInfo reads IHDR, compareManifests buckets honestly", () => {
  const png = Buffer.alloc(24);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(png);
  png.write("IHDR", 12, "ascii"); png.writeUInt32BE(720, 16); png.writeUInt32BE(1480, 20);
  assert.deepEqual(pngInfo(png), { width: 720, height: 1480 });
  assert.equal(pngInfo(Buffer.from("not a png at all......")), null);
  const cur = { "a.png": { sha256: "1" }, "b.png": { sha256: "2" }, "c.png": { sha256: "3" } };
  const base = { "a.png": { sha256: "1" }, "b.png": { sha256: "9" }, "d.png": { sha256: "4" } };
  assert.deepEqual(compareManifests(cur, base),
    { unchanged: ["a.png"], changed: ["b.png"], added: ["c.png"], missing: ["d.png"] });
});

test("axe-lite is a labelled subset, and the runner never fakes a pass", () => {
  for (const rule of ["html-lang", "single-h1", "image-alt", "form-label",
    "positive-tabindex", "aria-hidden-focusable", "table-caption"])
    assert.ok(AXE_LITE_SOURCE.includes(rule), `axe-lite covers ${rule}`);
  const runner = read("scripts/e2e.mjs");
  assert.match(runner, /axe-lite subset \(NOT axe-core/);
  assert.match(runner, /SKIP — no Chromium found/);
  assert.match(runner, /process\.exit\(2\)/);
  // No mutating verbs against the app: the harness only navigates/reads.
  assert.ok(!/method:\s*"(POST|PUT|PATCH|DELETE)"/.test(runner), "runner sends no mutations");
  // Zero new deps: harness imports Node built-ins + the local lib only.
  for (const src of [runner, read("scripts/e2e-lib.mjs")])
    for (const m of src.matchAll(/from "([^"]+)"/g))
      assert.ok(m[1].startsWith("node:") || m[1].startsWith("./"), `unexpected import: ${m[1]}`);
});
