// Read-only smoke checks against a running deployment. No AI spend:
// this never calls /api/decision, /api/scan or /api/news, and the only
// /api/history call uses an invalid ticker (rejected before any fetch).
//
// Usage:
//   npm run smoke                                  # live production
//   npm run smoke -- http://localhost:3000         # local dev server
//   SMOKE_BASE_URL=https://<preview>.vercel.app npm run smoke
// Exit code 0 = all checks passed, 1 = at least one failed.

const arg = process.argv[2]?.replace(/^--base=/, "");
const base = (arg || process.env.SMOKE_BASE_URL || "https://youcisla-trade-bot.vercel.app").replace(/\/$/, "");
const TIMEOUT_MS = 20_000;

let failures = 0;
function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures++;
}

async function get(path) {
  const res = await fetch(`${base}${path}`, {
    headers: { accept: "application/json, text/html" },
    redirect: "manual",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // HTML page, not JSON — fine for / and /login.
  }
  return { status: res.status, text, json };
}

console.log(`Smoke checks against ${base} (read-only, no AI calls)\n`);

try {
  const home = await get("/");
  check("GET / is 200", home.status === 200, `HTTP ${home.status}`);
  check(
    "GET / carries Real read-only + paper labelling",
    /real account/i.test(home.text) && /paper/i.test(home.text),
  );

  const login = await get("/login");
  check("GET /login is 200 (dedicated sign-in portal)", login.status === 200, `HTTP ${login.status}`);
  check("GET /login mentions eToro sign-in", /etoro/i.test(login.text));

  const status = await get("/api/status");
  check("GET /api/status is 200", status.status === 200, `HTTP ${status.status}`);
  check(
    "/api/status is paper-only with live trading disabled",
    status.json?.live_trading_enabled === false && status.json?.trading_mode === "paper-only",
    `live_trading_enabled=${status.json?.live_trading_enabled} trading_mode=${status.json?.trading_mode}`,
  );
  check(
    "/api/status defaults to the Real account view",
    status.json?.account_default === "real",
    `account=${status.json?.account} account_default=${status.json?.account_default}`,
  );

  const universe = await get("/api/universe?q=apple");
  check("GET /api/universe?q=apple is 200", universe.status === 200, `HTTP ${universe.status}`);
  const items = Array.isArray(universe.json?.items) ? universe.json.items : [];
  check(
    "/api/universe search finds AAPL",
    items.some((i) => i?.symbol === "AAPL" || i?.ticker === "AAPL"),
    `${items.length} item(s) returned`,
  );
  const total = universe.json?.universe_total ?? universe.json?.counts?.all;
  check(
    "/api/universe reports a broad catalogue",
    typeof total === "number" && total > 100,
    `universe_total=${total}`,
  );

  const badTicker = await get("/api/history?ticker=%3Cscript%3E");
  check(
    "GET /api/history with an invalid ticker is rejected with 400",
    badTicker.status === 400,
    `HTTP ${badTicker.status}`,
  );

  const health = await get("/api/etoro/health");
  check("GET /api/etoro/health is 200", health.status === 200, `HTTP ${health.status}`);
  check(
    "/api/etoro/health reports ok without secret values",
    health.json?.status === "ok" &&
      !/ETORO_CLIENT_SECRET\s*[:=]\s*[^"f]/.test(health.text),
    `status=${health.json?.status} needs_setup=${health.json?.needs_setup}`,
  );
} catch (err) {
  check("smoke run completed without a network error", false, String(err?.message ?? err));
}

console.log(failures === 0 ? "\nSmoke: all checks passed." : `\nSmoke: ${failures} check(s) FAILED.`);
process.exit(failures === 0 ? 0 : 1);
