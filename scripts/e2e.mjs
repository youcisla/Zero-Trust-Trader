// Sprint 7 slice — TEST-02 / UX-24 browser harness (zero new deps).
// Drives a system Chromium over CDP using Node >=22 built-ins only
// (fetch + WebSocket). No Playwright/Puppeteer download, no lockfile
// change. If no Chromium exists it exits 2 (SKIP) — never a fake pass.
//
// Usage:
//   node scripts/e2e.mjs                          # http://localhost:3000
//   node scripts/e2e.mjs --base=https://<preview>.vercel.app
//   node scripts/e2e.mjs --only=guest-login,guest-home --all-viewports
//   node scripts/e2e.mjs --update-baselines       # bless current shots
// Env: E2E_BASE_URL, CHROME_PATH, E2E_COOKIES_FILE (fixture session,
// out-of-repo JSON [{name,value,...}]; local base only), E2E_AXE_PATH
// (axe-core axe.min.js; without it the axe-lite subset runs and is
// labelled as such). Output: test-results/e2e/ (gitignored) —
// screenshots + report.json + manifest.json. Exit 0 pass / 1 fail / 2 skip.
// Read-only: no mutating step; /api/decision + /api/scan are blocked
// in-browser by default so a run cannot spend AI budget.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  AI_ENDPOINTS, AXE_CORE_SOURCE, AXE_LITE_SOURCE, DEFAULT_VIEWPORT_IDS,
  VIEWPORTS, checkPageText, compareManifests, guardRun, planJourneys,
  pngInfo, screenshotName,
} from "./e2e-lib.mjs";

const args = Object.fromEntries(process.argv.slice(2).map((a) => {
  const [k, ...v] = a.replace(/^--/, "").split("=");
  return [k, v.length ? v.join("=") : true];
}));
const base = String(args.base || process.env.E2E_BASE_URL || "http://localhost:3000").replace(/\/$/, "");
const outDir = String(args.out || "test-results/e2e");
const baselineDir = String(args["baseline-dir"] || "test-results/e2e-baselines");
const allowAi = Boolean(args["allow-ai-endpoints"]);
const cookiesFile = process.env.E2E_COOKIES_FILE || null;
const guard = guardRun({ base, hasCookies: Boolean(cookiesFile), allowAiEndpoints: allowAi });
if (guard) { console.error(`e2e: ${guard}`); process.exit(2); }

const chromePath = [args.chrome, process.env.CHROME_PATH,
  "C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "/opt/meta-chromium/chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser",
  "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable",
].find((p) => p && existsSync(String(p)));
if (!chromePath) {
  console.error("e2e: SKIP — no Chromium found (set CHROME_PATH). Not a pass.");
  process.exit(2);
}
const axePath = [process.env.E2E_AXE_PATH, "node_modules/axe-core/axe.min.js"]
  .find((p) => p && existsSync(p));
const axeMode = axePath ? `axe-core (${axePath})` : "axe-lite subset (NOT axe-core — no contrast/target-size)";
const viewports = VIEWPORTS.filter((v) =>
  args["all-viewports"] || DEFAULT_VIEWPORT_IDS.includes(v.id));
const plan = planJourneys({
  hasCookies: Boolean(cookiesFile),
  only: args.only ? String(args.only).split(",") : null,
});
console.log(`e2e against ${base} · chrome=${chromePath} · a11y=${axeMode}`);
for (const j of plan.filter((j) => !j.run)) console.log(`SKIP  ${j.id} — ${j.skipReason}`);

// --- minimal CDP client -------------------------------------------------
const profile = mkdtempSync(join(tmpdir(), "ztt-e2e-"));
const chrome = spawn(String(chromePath), [
  "--headless=new", "--no-sandbox", "--disable-gpu", "--hide-scrollbars",
  "--disable-dev-shm-usage", "--no-first-run",
  "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank",
], { stdio: ["ignore", "ignore", "pipe"] });
const wsUrl = await new Promise((resolve, reject) => {
  let buf = "";
  const t = setTimeout(() => reject(new Error("chromium did not start in 15s")), 15_000);
  chrome.stderr.on("data", (d) => {
    buf = (buf + d).slice(-2000);
    const m = buf.match(/DevTools listening on (ws:\/\/\S+)/);
    if (m) { clearTimeout(t); resolve(m[1]); }
  });
  chrome.on("exit", (c) => {
    clearTimeout(t);
    // Surface the browser's own reason (e.g. a policy-gated Chromium
    // build) so a SKIP is diagnosable, not mysterious.
    const tail = buf.trim().split("\n").slice(-2).join(" ").slice(0, 300);
    reject(new Error(`chromium exited ${c}${tail ? `: ${tail}` : ""}`));
  });
}).catch((e) => {
  console.error(`e2e: SKIP — ${e.message}`);
  rmSync(profile, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
  process.exit(2);
});

const ws = new WebSocket(wsUrl);
await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
let seq = 0;
const pending = new Map(), listeners = new Map();
ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) reject(new Error(msg.error.message));
    else resolve(msg.result);
  } else if (msg.method) {
    for (const fn of listeners.get(msg.method) ?? []) fn(msg.params, msg.sessionId);
  }
};
const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
  const id = ++seq;
  pending.set(id, { resolve, reject });
  ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
});
const on = (method, fn) => listeners.set(method, [...(listeners.get(method) ?? []), fn]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const { targetId } = await send("Target.createTarget", { url: "about:blank" });
const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
const page = (method, params) => send(method, params, sessionId);
await page("Page.enable"); await page("Runtime.enable"); await page("Network.enable");
await page("Emulation.setEmulatedMedia", {
  features: [{ name: "prefers-reduced-motion", value: "reduce" }],
});
if (cookiesFile) { // values are never logged
  const cookies = JSON.parse(readFileSync(cookiesFile, "utf8"));
  for (const c of cookies) await page("Network.setCookie", { url: base, ...c });
  console.log(`fixture session: ${cookies.length} cookie(s) loaded (values not logged)`);
}

// Request policy: block AI endpoints (and, for api-down journeys, all
// /api/*) inside the browser — the server is never asked to spend.
let blockAllApi = false;
let practiceHistory = null, practiceActive = false;
on("Network.responseReceived", ({ requestId, response }) => {
  if (!practiceActive) return;
  const url = new URL(response.url);
  if (url.origin === new URL(base).origin && url.pathname === "/api/history" &&
      url.searchParams.get("ticker") === "SPY" && url.searchParams.get("timeframe") === "1Y")
    practiceHistory = requestId;
});
const blocked = [];
await page("Fetch.enable", { patterns: [{ urlPattern: "*" }] });
on("Fetch.requestPaused", async ({ requestId, request }) => {
  let path = "";
  try { path = new URL(request.url).pathname; } catch { /* data:/blob: — continue */ }
  const block = (practiceActive && (request.method !== "GET" || path === "/api/connect")) ||
    (blockAllApi && path.startsWith("/api/")) ||
    (!allowAi && AI_ENDPOINTS.some((p) => path === p));
  try {
    if (block) { blocked.push(path); await page("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" }); }
    else await page("Fetch.continueRequest", { requestId });
  } catch { /* target closing */ }
});
let pageErrors = [], consoleErrors = [];
on("Runtime.exceptionThrown", ({ exceptionDetails }) =>
  pageErrors.push(exceptionDetails?.exception?.description ?? exceptionDetails?.text ?? "exception"));
on("Runtime.consoleAPICalled", ({ type, args: a }) => {
  if (type === "error") consoleErrors.push(a.map((x) => x.value ?? x.description ?? "").join(" "));
});
const evaluate = async (expression) => {
  const r = await page("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? "evaluate failed");
  return r.result.value;
};

// Replay only. Use the same public history response the browser received,
// independently reconcile the ledger in cents, and never submit a ticket.
async function checkPractice() {
  assert.ok(practiceHistory, "Missing SPY history response");
  const response = await page("Network.getResponseBody", { requestId: practiceHistory });
  const data = JSON.parse(response.base64Encoded ? Buffer.from(response.body, "base64").toString() : response.body);
  assert.equal(data.currency, "USD");
  assert.equal(data.coverage.interval, "1d");
  const [first, entry, exit] = data.candles;
  assert.ok(exit && first.time < entry.time && entry.time < exit.time, "Need three chronological SPY bars");
  const snapshot = () => evaluate(`(() => {
    const root = document.querySelector('[aria-label="Local replay"]');
    const stats = Object.fromEntries([...root.querySelectorAll(':scope > dl dt')].map(dt =>
      [dt.textContent, Math.round(Number(dt.nextElementSibling.textContent.replaceAll(',', '')) * 100)]));
    const sell = [...root.querySelectorAll('button')].find(b => b.textContent.trim() === 'Sell');
    return { stats, bar: root.querySelector('progress').value, sellDisabled: sell.disabled,
      size: Number(root.querySelector('#practice-size').value),
      events: [...root.querySelectorAll('[aria-label="Practice events"] li')].map(li => li.textContent) };
  })()`);
  const act = async (label, eventCount, size = 1) => {
    assert.ok(await evaluate(`(() => {
      const b = [...document.querySelectorAll('[aria-label="Local replay"] button')]
        .find(b => b.textContent.trim() === ${JSON.stringify(label)});
      if (!b || b.disabled) return false;
      b.click();
      return true;
    })()`), `Practice control unavailable: ${label}`);
    for (let i = 0; i < 30; i++) {
      const state = await snapshot();
      if (state.events.length === eventCount && state.size === size) return state;
      await sleep(50);
    }
    throw new Error(`Practice did not update after ${label}`);
  };
  const reconcile = ({ stats, sellDisabled, bar }, expectedBar, cash, units, position, fees) => {
    assert.equal(bar, expectedBar, "Replay cursor");
    assert.equal(stats.Cash, cash, "Cash (cents)");
    assert.equal(stats["Position × " + units], position, "Marked position (cents)");
    assert.equal(stats.Fees, fees, "Fees (cents)");
    assert.equal(stats.Equity, cash + position, "Equity (cents)");
    assert.equal(stats["Net P&L"], cash + position - 1_000_000, "Net P&L (cents)");
    assert.equal(sellDisabled, units === 0, "No short selling");
  };
  const start = await snapshot();
  const date = bar => new Date(bar.time * 1000).toISOString().slice(0, 10);
  reconcile(start, 1, 1_000_000, 0, 0, 0);
  assert.equal(start.events.length, 1);
  assert.ok(start.events[0].startsWith(date(first)));
  const buy = await act("Buy", 2);
  assert.deepEqual(buy.stats, start.stats, "Queueing a buy changed balances");
  const held = await act("Step one bar", 3);
  const paid = Math.ceil(entry.open * 10005 / 100);
  const cash = 1_000_000 - paid - 100;
  reconcile(held, 2, cash, 1, Math.round(entry.close * 100), 100);
  assert.ok(held.events[0].startsWith(date(entry)));
  assert.match(held.events[0], /Buy × 1 at .*fee 1\.00/);
  assert.ok((await act("5", 3, 5)).sellDisabled, "Sale above held units allowed");
  assert.deepEqual(await act("Held units", 3), held);
  const sell = await act("Sell", 4);
  assert.deepEqual(sell.stats, held.stats, "Queueing a sale changed balances");
  assert.ok(sell.sellDisabled, "Duplicate sale allowed");
  const flat = await act("Step one bar", 5);
  const received = Math.floor(exit.open * 9995 / 100);
  reconcile(flat, 3, cash + received - 100, 0, 0, 200);
  assert.ok(flat.events[0].startsWith(date(exit)));
  assert.match(flat.events[0], /Sell × 1 at .*fee 1\.00/);
  assert.equal(flat.stats["Slippage + rounding"], Math.round(paid - received + (exit.open - entry.open) * 100));
  assert.deepEqual(await act("Restart", 1), start, "Restart did not restore the opening state");
  assert.deepEqual(blocked, [], "Unexpected network action during replay");
}

mkdirSync(outDir, { recursive: true });
const results = [], manifest = {};
let failures = 0;
for (const journey of plan.filter((j) => j.run)) {
  for (const vp of viewports) {
    const name = screenshotName(journey.id, vp.id);
    const fails = [];
    pageErrors = []; consoleErrors = []; blocked.length = 0;
    blockAllApi = Boolean(journey.blockApi);
    practiceActive = journey.id === "guest-practice";
    practiceHistory = null;
    try {
      await page("Emulation.setDeviceMetricsOverride", {
        width: vp.width, height: vp.height,
        deviceScaleFactor: vp.deviceScaleFactor, mobile: vp.mobile,
      });
      const loaded = new Promise((r) => {
        const fn = () => r();
        on("Page.loadEventFired", fn);
        setTimeout(r, 20_000);
      });
      const nav = await page("Page.navigate", { url: `${base}${journey.path}` });
      if (nav.errorText) fails.push(`navigation: ${nav.errorText}`);
      await loaded; await sleep(1200); // settle: fonts, first data paint
      // Wait for the first status response on cold starts, retaining all assertions.
      for (let attempt = 0; attempt < 20; attempt++) {
        if (!(await evaluate("document.body?.innerText.includes('Checking trading status')"))) break;
        await sleep(150);
      }
      const ready = journey.id === "guest-research" ? '[aria-label="Simulation results"]'
        : journey.id === "guest-practice" ? '[aria-label="Practice events"]' : null;
      if (ready) {
        for (let attempt = 0; attempt < 50; attempt++) {
          if (await evaluate("!!document.querySelector(" + JSON.stringify(ready) + ")")) break;
          await sleep(200);
        }
      }
      const text = await evaluate("document.body ? document.body.innerText : ''");
      fails.push(...checkPageText(journey, text));
      // a11y: real axe-core if supplied, else the labelled lite subset.
      let violations;
      if (axePath) {
        await evaluate(readFileSync(axePath, "utf8"));
        violations = await evaluate(AXE_CORE_SOURCE);
        for (const v of violations.filter((v) => ["critical", "serious"].includes(v.impact)))
          fails.push(`axe ${v.rule} (${v.impact}): ${v.detail}`);
      } else {
        violations = await evaluate(AXE_LITE_SOURCE);
        for (const v of violations) fails.push(`axe-lite ${v.rule}: ${v.detail}`);
      }
      // Keyboard walk (desktop only): focus must actually move.
      let focusTrail = null;
      if (journey.keyboard && vp.id === "desktop-1280") {
        focusTrail = [];
        for (let i = 0; i < 12; i++) {
          await page("Input.dispatchKeyEvent", { type: "keyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
          await page("Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
          await sleep(60);
          focusTrail.push(await evaluate(
            "(()=>{const e=document.activeElement;return e?e.tagName+':'+(e.getAttribute('aria-label')||e.innerText||e.id||'').trim().slice(0,40):'none'})()"));
        }
        if (new Set(focusTrail).size < 3) fails.push(`keyboard: focus barely moved (${focusTrail.join(" | ")})`);
      }
      // Freeze motion for a stable shot (reduced-motion already emulated).
      await evaluate(`(()=>{const s=document.createElement('style');
        s.textContent='*{animation:none!important;transition:none!important;caret-color:transparent!important}';
        document.head.appendChild(s);window.scrollTo(0,0)})()`);
      await sleep(150);
      const shot = await page("Page.captureScreenshot", { format: "png", fromSurface: true });
      const buf = Buffer.from(shot.data, "base64");
      const info = pngInfo(buf);
      if (!info) fails.push("screenshot is not a valid PNG");
      writeFileSync(join(outDir, name), buf);
      manifest[name] = { sha256: createHash("sha256").update(buf).digest("hex"), ...info };
      // Exercise local controls after capturing the default view.
      if (journey.id === "guest-home" || journey.id === "guest-markets") {
        const label = journey.id === "guest-home" ? "AAPL" : "Down 1m";
        const selector = 'button[aria-pressed]';
        const control = `[...document.querySelectorAll("${selector}")].find(b => b.textContent.trim().startsWith("${label}"))`;
        await evaluate(control + "?.click()");
        await sleep(250);
        if (!(await evaluate(control + '?.getAttribute("aria-pressed") === "true"'))) {
          fails.push("Selection failed: " + label);
        }
      }
      if (journey.id === "guest-home") {
        const watch = 'main details input[type="checkbox"]';
        await evaluate("document.querySelector(" + JSON.stringify(watch) + ").click()");
        await sleep(120);
        if (await evaluate("!!document.querySelector('[aria-label=Watchlist]') || JSON.parse(localStorage.getItem('desk-layout-v1')).watch !== false"))
          fails.push("Watchlist preference failed");
        await evaluate("document.querySelector(" + JSON.stringify(watch) + ").click()");
        await sleep(120);
        for (const period of [50, 200]) {
          const toggle = `[...document.querySelectorAll('#chart button')].find(b => b.textContent.trim() === 'EMA ${period}')`;
          await evaluate(toggle + "?.click()");
          await sleep(100);
          if (!(await evaluate(toggle + '?.getAttribute("aria-pressed") === "false"')))
            fails.push("EMA toggle failed: " + period);
        }
        if (!(await evaluate(`document.querySelector('main a[href="/decide/AAPL"]') !== null`)))
          fails.push("Watchlist selection did not update the decision link");
      }
      if (journey.id === "guest-practice") {
        await checkPractice();
      }
      if (journey.id === "guest-research") {
        if (!(await evaluate(`!!document.querySelector('[aria-label="Simulation results"]')`)))
          fails.push("SPY replay failed");
        await evaluate("document.querySelector('#research-symbol').select()");
        await page("Input.insertText", {text: "Micros"});
        await sleep(150);
        for (const type of ["keyDown","keyUp"]) await page("Input.dispatchKeyEvent", { type, key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
        await sleep(750);
        if (!(await evaluate("document.querySelector('#research-symbol').value === 'MSFT'")))
          fails.push("Symbol completion failed");
      }
      if (journey.id === "guest-decide-aapl") {
        await evaluate(`[...document.querySelectorAll('#practice button')].find(b => b.textContent.includes('Open paper ticket for AAPL'))?.click()`);
        await sleep(350);
        if (!(await evaluate("Boolean(document.querySelector('#practice input'))")))
          fails.push("Paper ticket did not open for AAPL");
      }
      for (const e of pageErrors) fails.push(`pageerror: ${String(e).slice(0, 200)}`);
      results.push({ journey: journey.id, state: journey.state, viewport: vp.id,
        screenshot: name, violations, focusTrail,
        consoleErrors: consoleErrors.slice(0, 5), blocked: [...new Set(blocked)], fails });
    } catch (err) {
      fails.push(String(err?.message ?? err));
      results.push({ journey: journey.id, state: journey.state, viewport: vp.id, screenshot: name, fails });
    }
    failures += fails.length;
    console.log(`${fails.length ? "FAIL" : "PASS"}  ${journey.id} @ ${vp.id}` +
      (fails.length ? `\n      ${fails.join("\n      ")}` : ""));
  }
}
blockAllApi = false;

// Visual compare vs baselines (byte-hash; see docs for limits).
let visual = null;
const baselineManifestPath = join(baselineDir, "manifest.json");
if (args["update-baselines"]) {
  mkdirSync(baselineDir, { recursive: true });
  for (const name of Object.keys(manifest)) copyFileSync(join(outDir, name), join(baselineDir, name));
  writeFileSync(baselineManifestPath, JSON.stringify(manifest, null, 2));
  console.log(`baselines updated: ${Object.keys(manifest).length} shot(s) -> ${baselineDir}/ (review before blessing)`);
} else if (existsSync(baselineManifestPath)) {
  visual = compareManifests(manifest, JSON.parse(readFileSync(baselineManifestPath, "utf8")));
  console.log(`visual vs baselines: ${visual.unchanged.length} unchanged, ` +
    `${visual.changed.length} changed, ${visual.added.length} new, ${visual.missing.length} missing` +
    (visual.changed.length ? `\n      changed: ${visual.changed.join(", ")}` : ""));
  if (args["fail-on-visual-change"] && (visual.changed.length || visual.missing.length)) failures++;
} else {
  console.log("visual: no baselines yet — run --update-baselines after eyeballing the shots.");
}
writeFileSync(join(outDir, "manifest.json"), JSON.stringify(manifest, null, 2));
writeFileSync(join(outDir, "report.json"), JSON.stringify({
  base, axeMode, generatedAt: new Date().toISOString(),
  skipped: plan.filter((j) => !j.run).map((j) => ({ id: j.id, reason: j.skipReason })),
  results, visual,
}, null, 2));
console.log(failures === 0
  ? `\ne2e: all run journeys passed (${results.length} shots in ${outDir}/). Skipped states are listed above, not passed.`
  : `\ne2e: ${failures} failure(s). Shots + report.json in ${outDir}/`);
ws.close();
if (chrome.exitCode === null && !chrome.signalCode) {
  await new Promise((resolve) => { chrome.once("exit", resolve); chrome.kill(); });
}
rmSync(profile, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
process.exit(failures === 0 ? 0 : 1);
