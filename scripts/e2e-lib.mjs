// Sprint 7 slice — TEST-02 / UX-24: browser e2e / axe / visual harness,
// pure half. Zero new dependencies: the runner (scripts/e2e.mjs) drives a
// system Chromium over CDP with Node's built-in fetch/WebSocket, and this
// module holds everything testable without a browser — the journey/state
// spec, the axe-lite DOM audit, PNG/manifest helpers, and safety guards.
//
// Honesty rules baked in (see docs/e2e-axe-visual.md):
//  - "axe-lite" is a small DOM subset, NOT axe-core. Real axe runs only
//    when an axe-core build is supplied (E2E_AXE_PATH / node_modules).
//  - Visual compare is byte-hash + dimensions, NOT a pixel diff.
//  - Connected journeys need a fixture session supplied out-of-repo;
//    without one they are SKIPPED with a reason, never faked as passed.
//  - No mutating step exists here: nothing flips the kill-switch, posts
//    a paper trade, or touches a Real account.

export const VIEWPORTS = [
  { id: "mobile-360", width: 360, height: 740, deviceScaleFactor: 2, mobile: true },
  { id: "tablet-768", width: 768, height: 1024, deviceScaleFactor: 1, mobile: false },
  { id: "desktop-1280", width: 1280, height: 800, deviceScaleFactor: 1, mobile: false },
  { id: "wide-1920", width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false },
];

/** Viewports shot by default; --all-viewports adds tablet + wide (UX-24). */
export const DEFAULT_VIEWPORT_IDS = ["mobile-360", "desktop-1280"];

// Canonical labels (AGENTS.md hard rule) — a journey that renders an app
// page must show them; a copy edit that drops one fails the run.
export const LABELS = {
  real: "Real account · read-only",
  demo: "Demo account · optional",
  paper: "Paper trading · no real orders",
  disclaimer: "Not financial advice",
};
const OVERCLAIMS = [/guaranteed (win|profit|return)/i, /live trading (is )?on/i, /wins every day/i];

/**
 * Journey/state spec. `state` is the auth/data state being photographed;
 * `requires` gates execution: null = guest-safe anywhere read-only,
 * "fixture-session" = needs E2E_COOKIES_FILE (out-of-repo, never Real
 * credentials in CI), "manual" = specified but never automated here.
 * `blockApi: true` fails every /api/* request in-browser to reach the
 * error/empty state deterministically (no server change, no AI spend).
 */
export const JOURNEYS = [
  { id: "guest-home", state: "guest", path: "/", requires: null,
    expectText: [LABELS.paper, LABELS.disclaimer] },
  { id: "guest-markets", state: "guest", path: "/markets", requires: null,
    expectText: [LABELS.paper, LABELS.disclaimer] },
  { id: "guest-decide-aapl", state: "guest", path: "/decide/AAPL", requires: null,
    expectText: [LABELS.disclaimer] },
  { id: "guest-portfolio", state: "guest", path: "/portfolio", requires: null,
    expectText: [LABELS.disclaimer] },
  { id: "guest-practice", state: "guest", path: "/practice?ticker=SPY", requires: null,
    expectText: ["Practice replay", LABELS.disclaimer] },
  { id: "guest-research", state: "guest", path: "/research?ticker=SPY", requires: null,
    expectText: ["Research lab", LABELS.disclaimer] },
  { id: "guest-evidence", state: "guest", path: "/evidence", requires: null,
    expectText: [LABELS.disclaimer] },
  { id: "guest-risk", state: "guest", path: "/risk", requires: null,
    expectText: ["kill-switch", LABELS.disclaimer] },
  { id: "guest-login", state: "guest", path: "/login", requires: null,
    expectText: ["eToro", LABELS.disclaimer], keyboard: true },
  { id: "guest-login-demo", state: "guest", path: "/login?account=demo", requires: null,
    expectText: ["Demo", LABELS.disclaimer] },
  // Every connect-error code from src/components/connect-errors.ts lands
  // here; raw codes must never reach the user (checked in the runner).
  { id: "login-error-expired", state: "expired-or-error", path: "/login?error=invalid_state",
    requires: null, expectText: ["expired"], forbidText: ["invalid_state"] },
  { id: "login-error-denied", state: "expired-or-error", path: "/login?error=etoro_denied",
    requires: null, expectText: ["cancelled"], forbidText: ["etoro_denied"] },
  { id: "guest-home-api-down", state: "guest+api-error", path: "/", requires: null,
    blockApi: true, expectText: [LABELS.disclaimer] },
  { id: "guest-markets-api-down", state: "guest+api-error", path: "/markets", requires: null,
    blockApi: true, expectText: [LABELS.disclaimer] },
  { id: "legal-privacy", state: "guest", path: "/privacy", requires: null, expectText: [] },
  { id: "legal-terms", state: "guest", path: "/terms", requires: null, expectText: [] },
  { id: "legal-mentions", state: "guest", path: "/mentions-legales", requires: null, expectText: [] },
  // Connected states: fixture session only. Real is the default view and
  // must be labelled read-only; Demo only when explicitly chosen.
  { id: "connected-real-portfolio", state: "connected-real", path: "/portfolio?connected=1&account=real",
    requires: "fixture-session", expectText: [LABELS.real, LABELS.paper, LABELS.disclaimer] },
  { id: "connected-demo-portfolio", state: "connected-demo", path: "/portfolio?connected=1&account=demo",
    requires: "fixture-session", expectText: [LABELS.demo, LABELS.paper, LABELS.disclaimer] },
  { id: "connected-real-home", state: "connected-real", path: "/?connected=1&account=real",
    requires: "fixture-session", expectText: [LABELS.real, LABELS.disclaimer] },
  // Specified, deliberately not automated: flipping the kill-switch is a
  // mutating operator action. Screenshot it manually on a fixture/local
  // instance (docs/e2e-axe-visual.md §Journey states) — never in CI
  // against production, never with a Real session.
  { id: "kill-switch-on-risk", state: "connected-real+kill-switch-on", path: "/risk",
    requires: "manual", expectText: ["kill-switch"] },
];

/** Endpoints the runner blocks in-browser by default: decision/scan can
 *  spend AI budget. --allow-ai-endpoints (local fixture only) lifts this. */
export const AI_ENDPOINTS = ["/api/decision", "/api/scan"];

export function isLocalBase(base) {
  try {
    const { hostname } = new URL(base);
    return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1";
  } catch { return false; }
}

/** Safety gate, pure so it is unit-tested: returns an error string or null.
 *  Production (non-local) runs are guest + read-only only — no fixture
 *  cookies, no AI endpoints. Manual journeys never run anywhere. */
export function guardRun({ base, hasCookies, allowAiEndpoints }) {
  if (!/^https?:\/\//.test(base ?? "")) return `base must be http(s), got: ${base}`;
  if (!isLocalBase(base) && hasCookies)
    return "refusing fixture cookies against a non-local base (session leak / Real-account risk)";
  if (!isLocalBase(base) && allowAiEndpoints)
    return "refusing --allow-ai-endpoints against a non-local base (AI spend)";
  return null;
}

export function planJourneys({ hasCookies, only } = {}) {
  return JOURNEYS
    .filter((j) => !only || only.includes(j.id))
    .map((j) => {
      if (j.requires === "manual")
        return { ...j, run: false, skipReason: "manual-only (mutating operator state)" };
      if (j.requires === "fixture-session" && !hasCookies)
        return { ...j, run: false, skipReason: "needs E2E_COOKIES_FILE fixture session" };
      return { ...j, run: true, skipReason: null };
    });
}

export function screenshotName(journeyId, viewportId) {
  const clean = (s) => String(s).replace(/[^a-z0-9-]+/gi, "-").toLowerCase();
  return `${clean(journeyId)}--${clean(viewportId)}.png`;
}

/** PNG signature + IHDR dimensions, no decoder needed. Null if not a PNG. */
export function pngInfo(buf) {
  if (!buf || buf.length < 24) return null;
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (!sig.every((b, i) => buf[i] === b)) return null;
  if (buf.toString("ascii", 12, 16) !== "IHDR") return null;
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

/** Compare a fresh manifest {name:{sha256,width,height}} to baselines.
 *  Byte equality only — a changed hash means "look", not "regression". */
export function compareManifests(current, baseline) {
  const out = { unchanged: [], changed: [], added: [], missing: [] };
  for (const [name, cur] of Object.entries(current)) {
    const base = baseline?.[name];
    if (!base) out.added.push(name);
    else if (base.sha256 === cur.sha256) out.unchanged.push(name);
    else out.changed.push(name);
  }
  for (const name of Object.keys(baseline ?? {}))
    if (!(name in current)) out.missing.push(name);
  for (const v of Object.values(out)) v.sort();
  return out;
}

/** Text assertions for one rendered page (innerText). Pure. */
export function checkPageText(journey, text) {
  const failures = [];
  const hay = String(text ?? "").replace(/\s+/g, " ");
  for (const needle of journey.expectText ?? [])
    if (!hay.toLowerCase().includes(needle.toLowerCase()))
      failures.push(`missing expected text: ${JSON.stringify(needle)}`);
  for (const needle of journey.forbidText ?? [])
    if (hay.includes(needle)) failures.push(`forbidden text present: ${JSON.stringify(needle)}`);
  for (const re of OVERCLAIMS)
    if (re.test(hay)) failures.push(`overclaim present: ${re}`);
  return failures;
}

/**
 * axe-lite: a deliberately small DOM audit, evaluated in the page.
 * Covers what static source tests cannot see rendered: accessible names,
 * labels, alt text, lang/title, heading order, duplicate ids, positive
 * tabindex, aria-hidden focusables. It does NOT check contrast, target
 * size, or focus visibility — that needs real axe-core (docs §Axe).
 * Returns [{rule, detail}] — empty means this subset passed, nothing more.
 */
export const AXE_LITE_SOURCE = `(() => {
  const out = [];
  const name = (el) => (el.getAttribute("aria-label") || el.innerText || el.value || el.title || "").trim();
  if (!document.documentElement.lang) out.push({rule:"html-lang",detail:"<html> has no lang"});
  if (!document.title.trim()) out.push({rule:"document-title",detail:"empty <title>"});
  const h1 = document.querySelectorAll("h1").length;
  if (h1 !== 1) out.push({rule:"single-h1",detail:h1 + " <h1> elements"});
  let last = 0;
  for (const h of document.querySelectorAll("h1,h2,h3,h4,h5,h6")) {
    const lvl = Number(h.tagName[1]);
    if (last && lvl > last + 1) out.push({rule:"heading-order",detail:"h"+last+" -> h"+lvl+": "+h.innerText.slice(0,60)});
    last = lvl;
  }
  const ids = new Map();
  for (const el of document.querySelectorAll("[id]")) ids.set(el.id, (ids.get(el.id)||0)+1);
  for (const [id,n] of ids) if (n > 1) out.push({rule:"duplicate-id",detail:id+" x"+n});
  for (const img of document.querySelectorAll("img"))
    if (!img.hasAttribute("alt")) out.push({rule:"image-alt",detail:img.src.slice(0,80)});
  for (const el of document.querySelectorAll("button, a[href], [role=button]"))
    if (!name(el) && !el.querySelector("img[alt]:not([alt=''])"))
      out.push({rule:"control-name",detail:el.tagName+" "+(el.getAttribute("href")||"").slice(0,60)});
  for (const el of document.querySelectorAll("input, select, textarea")) {
    if (el.type === "hidden") continue;
    const labelled = el.getAttribute("aria-label") || el.getAttribute("aria-labelledby") ||
      (el.id && document.querySelector('label[for="' + CSS.escape(el.id) + '"]')) || el.closest("label");
    if (!labelled) out.push({rule:"form-label",detail:el.tagName+"#"+(el.id||el.name||el.type)});
  }
  for (const el of document.querySelectorAll("[tabindex]"))
    if (Number(el.getAttribute("tabindex")) > 0)
      out.push({rule:"positive-tabindex",detail:el.tagName+" tabindex="+el.getAttribute("tabindex")});
  for (const el of document.querySelectorAll('[aria-hidden="true"] a[href], [aria-hidden="true"] button, [aria-hidden="true"] input'))
    if (el.offsetParent !== null) out.push({rule:"aria-hidden-focusable",detail:el.tagName+" "+name(el).slice(0,40)});
  for (const el of document.querySelectorAll("table"))
    if (!el.querySelector("caption") && !el.getAttribute("aria-label"))
      out.push({rule:"table-caption",detail:"table without caption/aria-label"});
  return out;
})()`;

/** Real axe-core run, used only when an axe build was injected first. */
export const AXE_CORE_SOURCE = `window.axe.run(document, {
  runOnly: { type: "tag", values: ["wcag2a","wcag2aa","wcag21a","wcag21aa","wcag22aa"] },
  resultTypes: ["violations"],
}).then(r => r.violations.map(v => ({
  rule: v.id, impact: v.impact, detail: v.help + " (" + v.nodes.length + " node(s)) " + v.nodes[0]?.target.join(" "),
})))`;
