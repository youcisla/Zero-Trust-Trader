// Sprint 5 slice D — TEST-02 / AI-10 static regression tests.
//
// TEST-02 (High, deferred): "No e2e / a11y / visual tests (login portal,
// Real/Demo/Paper labelling, kill-switch UX all manual)". This file is the
// static-source half of that gap: it pins the exact account labels, the
// /login portal structure, the kill-switch UX copy/states, and the
// aria/keyboard affordances that exist in source today, so a copy or
// markup edit cannot silently drop or soften them. It is NOT a substitute
// for rendered e2e/a11y/visual tests (axe, keyboard walk, screenshots) —
// those still need a browser harness and remain open under TEST-02.
//
// AI-10 (Medium, deferred): "\"Multi-agent\" surface overstates the system;
// dead agents and a non-durable kill-switch". The dead-agent half is
// pinned here: AGENT_LIST must contain exactly the agents orchestrate()
// actually runs, /api/agents must describe that same set in that order,
// and user-facing source must carry no overclaim strings (guaranteed
// wins, multi-agent swarm, autonomous/self-evolving trading, live
// trading ON). Kill-switch durability itself is covered by the risk-store
// tests; here only its UX text/states are pinned.
//
// Static source reads follow the precedent in security-sprint4.test.ts
// (readFileSync of next.config.ts / package-lock.json). Zero new deps.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

const root = new URL("../", import.meta.url);
const read = (rel: string) => readFileSync(new URL(rel, root), "utf8");
/** Collapse JSX line breaks/indentation so copy checks survive reflow. */
const flat = (s: string) => s.replace(/\s+/g, " ");

function walk(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(new URL(dir, root), { withFileTypes: true })) {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) walk(rel, out);
    else if (/\.(ts|tsx)$/.test(e.name)) out.push(rel);
  }
  return out;
}
const srcFiles = walk("src");
const tsxFiles = srcFiles.filter((f) => f.endsWith(".tsx"));

/** Opening tags of form controls, brace/quote aware (onChange arrows
 *  contain ">" and would truncate a naive [^>]* match). */
function formControls(body: string): Array<{ tag: string; index: number }> {
  const out: Array<{ tag: string; index: number }> = [];
  for (const m of body.matchAll(/<(?:input|select|textarea)\b/g)) {
    let i = (m.index ?? 0) + m[0].length;
    let depth = 0;
    let quote = "";
    for (; i < body.length; i++) {
      const c = body[i];
      if (quote) { if (c === quote) quote = ""; }
      else if (c === '"' || c === "'" || c === "`") quote = c;
      else if (c === "{") depth++;
      else if (c === "}") depth--;
      else if (c === ">" && depth === 0) break;
    }
    out.push({ tag: body.slice(m.index, i + 1), index: m.index ?? 0 });
  }
  return out;
}

function assertContains(rel: string, needles: string[]) {
  const body = flat(read(rel));
  for (const n of needles)
    assert.ok(body.includes(flat(n)), `${rel} must contain: ${JSON.stringify(n)}`);
}

// ---------------------------------------------------------------- labels

test("TEST-02: canonical Real/Demo labels and Real default (src/lib/account.ts)", () => {
  const account = read("src/lib/account.ts");
  assert.match(account, /DEFAULT_ACCOUNT: Account = "real"/, "Real is the default on connection");
  assertContains("src/lib/account.ts", [
    '"Real account · read-only"',
    '"Demo account · optional"',
  ]);
  // Unrecognised values fall back to the Real default, never silently Demo.
  assert.match(account, /isAccount\(value\) \? value : DEFAULT_ACCOUNT/);
});

test("TEST-02: Real read-only / Demo optional / Paper labels on shell, login, dashboard", () => {
  for (const rel of [
    "src/components/AppShell.tsx",
    "src/components/LoginPortal.tsx",
    "src/components/Dashboard.tsx",
  ]) {
    assertContains(rel, ["Real account · read-only", "Demo account · optional"]);
  }
  for (const rel of ["src/components/AppShell.tsx", "src/components/LoginPortal.tsx"]) {
    assertContains(rel, ["Paper trading · no real orders"]);
  }
  // Toggle wording: Demo is always qualified "optional", Real never is.
  assertContains("src/components/AccountToggle.tsx", ['"Demo · optional"']);
  assertContains("src/components/LoginPortal.tsx", ['"Demo · optional"', '"Real account"']);
  // Header sub-line + footer keep the full boundary in plain words.
  assertContains("src/components/AppShell.tsx", [
    "Real account read-only",
    "Demo account optional",
    "Paper trading, no real orders",
    "Your Real account is read-only by default, Demo is optional, paper trading places no real orders, and live trading is OFF",
    "Not financial advice. Past momentum is not a prediction. You can lose money. No profit is promised anywhere in this app.",
  ]);
  // Metadata must not soften the boundary either.
  assertContains("src/app/layout.tsx", [
    "Real portfolio read-only by default (Demo optional)",
    "Paper trading — no real orders are placed. Not financial advice. You can lose money.",
  ]);
  assertContains("src/app/(app)/portfolio/PortfolioClient.tsx", [
    "Your Real eToro balance, positions and trades, read-only by default. Demo is optional.",
    "Trading in this app is paper only, so no real orders are placed.",
  ]);
  assertContains("src/components/PaperTicket.tsx", [
    // Mega-swarm copy, same boundary: practice only, no money, no broker.
    "Practice only. No real money moves and nothing is sent to a broker.",
  ]);
});

// ------------------------------------------------------------ login portal

test("TEST-02: /login is a standalone portal page, not a dashboard section", () => {
  const page = read("src/app/login/page.tsx");
  assert.match(page, /<main\b/, "login page has its own <main> landmark");
  assert.match(page, /<h1\b/, "login page has an h1");
  assertContains("src/app/login/page.tsx", [
    "<LoginPortal />",
    "<ConnectErrorBanner />",
    "read-only. Real is the default. Demo is optional.",
    "Explore markets without signing in",
    "Paper exploration needs no account",
    'aria-label="What you will see after connecting"',
    "Sign in with eToro to see your Real balance, positions and trades, read-only. Demo is optional. Paper trading — no real orders are placed. Not financial advice — you can lose money.",
  ]);
  // The portal must not be embedded in the app shell / dashboard.
  for (const rel of ["src/components/AppShell.tsx", "src/components/Dashboard.tsx"]) {
    assert.ok(!read(rel).includes("<LoginPortal"), `${rel} must not embed the login portal`);
  }
});

test("TEST-02: login portal states what connect can and cannot do", () => {
  assertContains("src/components/LoginPortal.tsx", [
    "Sign in to Zero-Trust Trader",
    "Connect eToro to see your Real balance, positions and trades here, read-only. Demo is optional. Trading in this app is paper only, so no real orders are placed.",
    "aria-label=\"eToro account type\"",
    "Your Real account is",
    "This app cannot place, modify or close an order — a Real trade is always a manual ticket you place in eToro itself.",
    "Demo uses virtual money on eToro",
    "Your Real account stays the default.",
    "Sign in with eToro (${account === \"real\" ? \"Real\" : \"Demo\"}, read-only)",
    "Redirecting to eToro…",
    "Disconnect &amp; revoke token at eToro",
    "You sign in on eToro's own page. We never see or store your password.",
    "This app does not use any trading, withdrawal or account-creation permission.",
    "this app cannot create eToro accounts",
    "Not financial advice. You can lose money.",
  ]);
  // Unknown connection state is "Checking…", never a premature claim.
  assertContains("src/components/LoginPortal.tsx", ['"Checking…"', '"Not connected"', '"Connected to eToro"']);
});

// ------------------------------------------------------------- kill-switch

test("TEST-02: kill-switch UX names every state and the veto (Risk panel)", () => {
  assertContains("src/components/RiskActivity.tsx", [
    "Risk — kill-switch",
    "The kill-switch disables paper trading too. Risk has the final veto — no agent can override it.",
    // Unknown (load failed) is named separately from Checking (loading);
    // neither is dressed up as OFF.
    'Kill-switch:{" "} {!risk ? riskError ? "Unknown" : "Checking…" : risk.killSwitch ? "ON — trading disabled" : "OFF"}',
    '"Turn kill-switch OFF"',
    '"Turn kill-switch ON"',
    "The kill-switch could not be changed. You may need to sign in with eToro first.",
    'role="alert"',
  ]);
  // The toggle is a real button, disabled while pending or state unknown —
  // a keyboard/AT user must never be offered a blind flip.
  const risk = read("src/components/RiskActivity.tsx");
  assert.match(risk, /<Button[^>]*disabled=\{toggle\.isPending \|\| !risk\}/s);
  assert.match(risk, /className="min-h-11"/, "kill-switch button keeps a ≥44px target");
});

test("TEST-02: kill-switch state is visible app-wide, not only on /risk", () => {
  assertContains("src/components/StatusStrip.tsx", [
    'Emergency stop (kill-switch):{" "}\n                  {!status ? (statusError ? "Unknown" : "Checking…") : status.risk.killSwitch ? "ON" : "OFF"}',
  ]);
  assertContains("src/components/AppShell.tsx", ["<StatusStrip"]);
  assertContains("src/components/Dashboard.tsx", [
    "Emergency stop (kill-switch) is ON",
    "until it is turned off on the Risk page.",
  ]);
  assertContains("src/app/(app)/risk/RiskClient.tsx", [
    "The emergency stop (kill-switch) disables paper trading too, and the risk check can block every suggestion on its own.",
  ]);
  assertContains("src/app/(app)/risk/page.tsx", [
    "Emergency stop (kill-switch), loss limits, activity audit log and setup checklist. Paper trading, no real orders. Not financial advice. You can lose money.",
  ]);
});

// ------------------------------------------------------- aria / keyboard

test("TEST-02: skip link, landmarks, nav labels and current-page state", () => {
  const shell = read("src/components/AppShell.tsx");
  assert.match(shell, /href="#main"[^>]*>\s*Skip to main content/s);
  assert.match(shell, /className="sr-only focus:not-sr-only/, "skip link appears on focus");
  assert.match(shell, /<main id="main"/, "skip-link target exists");
  assertContains("src/components/AppShell.tsx", [
    'aria-label="Main"',
    'aria-label="Footer"',
    'aria-label="Zero-Trust Trader — Overview"',
    "aria-current={active ? \"page\" : undefined}",
    'role="status"',
  ]);
  assert.match(read("src/app/layout.tsx"), /<html lang="en"/, "document language declared");
});

test("TEST-02: visible focus ring on the shared button and text inputs", () => {
  assertContains("src/components/ui/button.tsx", [
    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
    // Disabled keeps its cursor feedback instead of pointer-events-none,
    // so the reason it will not act stays discoverable.
    "disabled:cursor-not-allowed disabled:opacity-50",
  ]);
  // No raw control may remove the focus outline without replacing it
  // with the ring. (Sprint 6 fixed the UniverseBrowser select ring.)
  // instead of the ring every text input uses — visible, but uneven.)
  for (const rel of tsxFiles) {
    for (const { tag } of formControls(read(rel))) {
      if (/type="(?:checkbox|hidden)"/.test(tag)) continue;
      if (tag.includes("focus-visible:outline-none")) {
        assert.ok(
          tag.includes("focus-visible:ring-2"),
          `${rel}: outline removed without focus-visible ring: ${tag.slice(0, 120)}`,
        );
      }
    }
  }
});

test("TEST-02: every form control has a programmatic label", () => {
  let checked = 0;
  for (const rel of tsxFiles) {
    const body = read(rel);
    for (const m of formControls(body)) {
      const tag = m.tag;
      if (/type="hidden"/.test(tag)) continue;
      checked++;
      if (/aria-label=/.test(tag)) continue;
      const id = tag.match(/\bid="([^"]+)"/)?.[1];
      if (id) {
        assert.ok(
          body.includes(`htmlFor="${id}"`),
          `${rel}: control #${id} has no <label htmlFor="${id}">`,
        );
      } else {
        // No id: only acceptable wrapped in a <label> (e.g. the paper
        // ticket's confirm checkbox with its text beside it).
        const before = body.slice(Math.max(0, (m.index ?? 0) - 200), m.index);
        assert.ok(before.includes("<label"), `${rel}: unlabelled control: ${tag.slice(0, 120)}`);
      }
    }
  }
  assert.ok(checked >= 6, `expected to check the known controls, checked ${checked}`);
});

test("TEST-02: toggle groups expose pressed state; no click-only divs/spans", () => {
  for (const rel of [
    "src/components/AccountToggle.tsx",
    "src/components/LoginPortal.tsx",
    "src/components/PaperTicket.tsx",
    "src/components/HeroChart.tsx",
    "src/components/UniverseBrowser.tsx",
  ]) {
    const body = read(rel);
    // A visible label wired with aria-labelledby names the group just as
    // well as aria-label (PaperTicket's "Paper trade side").
    assert.match(body, /role="group" aria-(?:label|labelledby)=/, `${rel}: toggle group needs role+label`);
    assert.match(body, /aria-pressed=/, `${rel}: toggle buttons need aria-pressed`);
  }
  assertContains("src/components/AccountToggle.tsx", ['aria-label="eToro account to view"']);
  assertContains("src/components/LoginPortal.tsx", ['aria-label="eToro account type"']);
  assertContains("src/components/PaperTicket.tsx", [
    'aria-labelledby="paper-side-label"',
    "Paper trade side",
  ]);
  for (const rel of tsxFiles) {
    const body = read(rel);
    assert.ok(
      !/<(?:div|span|li|p)\b[^>]*\bonClick=/.test(body),
      `${rel}: click handler on a non-interactive element (keyboard-inaccessible)`,
    );
    assert.ok(
      !/tabIndex=\{[1-9]/.test(body),
      `${rel}: positive tabIndex breaks natural tab order`,
    );
  }
});

test("TEST-02: async states are announced (alert/status/live/busy)", () => {
  const all = tsxFiles.map(read).join("\n");
  for (const needle of ['role="alert"', 'role="status"', 'aria-live="polite"', 'aria-busy="true"']) {
    assert.ok(all.includes(needle), `no ${needle} anywhere in src/**/*.tsx`);
  }
  // Login errors and kill-switch errors specifically announce as alerts.
  // Sign-in errors render through ErrorBanner (role="alert" in
  // ui/states.tsx, with a retry); disconnect keeps its own alert.
  const portal = read("src/components/LoginPortal.tsx");
  assert.ok(
    (portal.match(/<ErrorBanner/g) ?? []).length >= 2,
    "sign-in failures use the alert ErrorBanner with retry",
  );
  assert.match(read("src/components/ui/states.tsx"), /role="alert"/);
  assert.ok(
    (portal.match(/role="alert"/g) ?? []).length >= 1,
    "disconnect error announces as role=alert",
  );
  assertContains("src/components/AiPanel.tsx", ['aria-live="polite"', 'role="status"']);
});

test("TEST-02: charts/tables/orb have text alternatives and keyboard regions", () => {
  assertContains("src/components/HeroChart.tsx", [
    'role="img"',
    "candlestick chart",
    'tabIndex={0} role="region" aria-label="Chart data table"',
  ]);
  assertContains("src/components/UniverseBrowser.tsx", [
    'tabIndex={0} role="region" aria-label="Market universe table"',
  ]);
  assertContains("src/components/PortfolioPanel.tsx", [
    'tabIndex={0} role="region" aria-label="Open positions table"',
  ]);
  // Decorative canvas hidden from AT; pause control is a pressed-state button.
  assertContains("src/components/UniverseOrbScene.tsx", ['aria-hidden="true"']);
  assertContains("src/components/UniverseOrb.tsx", ["aria-pressed={paused}", 'role="img"']);
  assertContains("src/components/Logo.tsx", ['role: "img" as const, "aria-label": "Zero-Trust Trader logo"', '"aria-hidden": true']);
  // Icon-only theme toggle is labelled for both directions.
  assertContains("src/components/AppShell.tsx", [
    '"Switch to dark mode"',
    '"Switch to light mode"',
  ]);
  // Reduced-motion is honoured globally.
  assertContains("src/app/globals.css", ["@media (prefers-reduced-motion: reduce)"]);
});

// ------------------------------------------------------------------- AI-10

const EXPECTED_AGENTS = ["news", "fundamentals", "scout", "skeptic", "chief", "risk", "jury"];

test("AI-10: AGENT_LIST is exactly the agents orchestrate() runs — no dead agents", () => {
  const agents = read("src/lib/agents.ts");
  const listBlock = agents.match(/export const AGENT_LIST = \[([\s\S]*?)\] as const/)?.[1];
  assert.ok(listBlock, "AGENT_LIST not found");
  const ids = [...listBlock.matchAll(/\{\s*id:\s*"([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(ids, EXPECTED_AGENTS, "advertised agents must equal executed agents");
  for (const dead of ["portfolio", "execution", "monitor", "evolution"]) {
    assert.ok(!ids.includes(dead), `dead agent "${dead}" is advertised again`);
  }
  // Every advertised agent actually emits a trace step in orchestrate().
  for (const id of EXPECTED_AGENTS) {
    assert.ok(
      agents.includes(`step(\n    "${id}"`) || agents.includes(`step("${id}"`),
      `agent "${id}" is listed but never runs (no step("${id}", …))`,
    );
  }
  // Each agent declares what it may NOT do; Risk cannot be overridden.
  assert.equal((listBlock.match(/mayNot:/g) ?? []).length, EXPECTED_AGENTS.length);
  assertContains("src/lib/agents.ts", ['mayNot: "Be overridden by any other agent"']);
});

test("AI-10: /api/agents describes the same agents, in order, votes-only", () => {
  assertContains("src/app/api/agents/route.ts", [
    `Agents run in order (${EXPECTED_AGENTS.join(", ")}) inside /api/decision`,
    "the Risk veto is a real gate — kill-switch ON or amount over max position means NO_TRADE",
    "AI votes only run when the deterministic gates pass",
    "The LLM only reads evidence and votes.",
  ]);
  // Mega-swarm copy, same votes-only boundary in plainer words.
  assertContains("src/components/AiPanel.tsx", [
    "Decision for {ticker}",
    "Safety checks decide. DeepSeek and Jev each cast one vote, and neither can approve, size, or place a trade on its own.",
    "If a checker is not set up, the answer is NO_TRADE.",
    "Every safety check passed, so a paper buy is suggested. No order is placed, and this is not a promise that the price will rise.",
    "Paper trading · no real orders",
  ]);
});

test("AI-10: no dead-agent / overclaim strings in user-facing source", () => {
  // Banned claims. Negated honesty copy ("No profit is promised",
  // "not a guarantee") deliberately does not match these patterns.
  const banned: Array<[RegExp, string]> = [
    [/guarantee[ds]?\s+(?:profit|win|return)/i, "guaranteed profit/win/return"],
    [/\bwins?\s+every\s+(?:day|trade)\b/i, "wins every day/trade"],
    [/\balways\s+wins?\b/i, "always wins"],
    [/\bnever\s+loses?\b/i, "never loses"],
    [/risk[- ]free\s+(?:profit|return|trading)/i, "risk-free profit/return/trading"],
    [/\bmulti[- ]agent\b/i, "multi-agent overclaim"],
    [/\bagent\s+swarm\b|\bswarm\s+of\s+agents\b/i, "agent-swarm overclaim"],
    [/\bautonomous\s+(?:trading\s+)?agent/i, "autonomous trading agent"],
    [/\bself[- ]evolving\s+(?:bot|trader|agent|system)/i, "self-evolving bot/trader"],
    [/live[ _]trading[ _]enabled["']?\s*[:=]\s*true/i, "live trading enabled"],
    [/\blive trading is ON\b/i, "live trading is ON"],
    [/\btrades?\s+for\s+you\b/i, "trades for you (negated copy must be reworded, e.g. 'Nothing traded for you')"],
  ];
  const hits: string[] = [];
  for (const rel of srcFiles) {
    read(rel).split("\n").forEach((line, i) => {
      for (const [re, label] of banned) {
        // "Nothing traded for you" is the honest negation on /login.
        if (label.startsWith("trades for you") && /nothing traded for you/i.test(line)) continue;
        if (re.test(line)) hits.push(`${rel}:${i + 1} [${label}] ${line.trim().slice(0, 140)}`);
      }
    });
  }
  assert.deepEqual(hits, [], `overclaim strings found:\n${hits.join("\n")}`);
});
