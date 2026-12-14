// Sprint 7 slice — UI/unslop: skeleton/freshness/false-zero, tabular,
// focus, states. Owned components only; Journey/Auth files untouched
// (AuthJourney, LoginPortal, AccountToggle, AppShell, login/*).
//
// False-zero rule (AGENTS.md: unknown stays null, renders "—"): missing
// momentum/change/counts must never render as 0%, an "up" arrow, or 0.
// Loading: shared LoadingState (aria-busy + sr-only label + skeletons
// sized like the content). Error: ErrorBanner with retry, stale data
// labelled. Empty: EmptyState. Freshness: as-of/fetched timestamps with
// date, plus "Refreshing…" on background refetch (UX-16 slice).
// Focus/targets: ring on links, summaries and scroll regions; 44px
// (h-11/min-h-11) controls (UX-15 slice). Numbers: .tnum (tabular).
//
// Static source reads, following a11y-sprint6.test.ts. Not a substitute
// for rendered axe/keyboard tests (TEST-02 remainder).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const root = new URL("../", import.meta.url);
const read = (p: string) => readFileSync(new URL(p, root), "utf8");
const RING = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const OWNED = [
  "src/components/Dashboard.tsx", "src/components/HeroChart.tsx",
  "src/components/PortfolioPanel.tsx", "src/components/RiskActivity.tsx",
  "src/components/StrategyChooser.tsx", "src/components/UniverseBrowser.tsx",
  "src/components/EvidencePanel.tsx", "src/components/AiPanel.tsx",
  "src/components/ui/states.tsx",
];

test("false-zero: no owned component coerces missing momentum/counts to 0", () => {
  for (const p of OWNED) {
    const body = read(p);
    assert.ok(!/momentumPct \?\? 0/.test(body), `${p}: momentumPct ?? 0 invents 0%`);
    assert.ok(!/n_decisions \?\? 0/.test(body), `${p}: n_decisions ?? 0 invents a count`);
  }
  const strat = read("src/components/StrategyChooser.tsx");
  assert.ok(strat.includes("pct == null ? ("), "missing momentum branch");
  assert.ok(strat.includes("momentum unknown, "), "missing momentum named for AT, rendered —");
  assert.ok(strat.includes("const known ="), "missing momentum excluded from bar scale");
  const dash = read("src/components/Dashboard.tsx");
  assert.ok(dash.includes("top.momentumPct != null"), "no up/down arrow for unknown momentum");
  assert.ok(!dash.includes("bottom?.ticker}"), "weakest line never prints undefined");
  const ev = read("src/components/EvidencePanel.tsx");
  assert.ok(ev.includes("An unknown number of"), "ephemeral count unknown, not 0");
});

test("false-zero: chart change is null (not 0% up) with <2 bars or zero base", () => {
  const chart = read("src/components/HeroChart.tsx");
  assert.ok(chart.includes("candles[0].close !== 0"), "zero base cannot yield Infinity%");
  assert.ok(/: null;/.test(chart), "unknown change stays null");
  assert.ok(chart.includes("change != null &&"), "change chip omitted when unknown");
  assert.ok(chart.includes('change != null ? `, ${change > 0 ? "up" : change < 0 ? "down" : "unchanged"}'),
    "aria-label makes no direction claim when change is unknown or zero");
  assert.ok(!chart.includes(": 0;\n  const digits"), "old false-zero change removed");
});

test("states: shared LoadingState; panels use skeleton/error/empty, not bare text", () => {
  const states = read("src/components/ui/states.tsx");
  assert.ok(states.includes("export function LoadingState"));
  assert.ok(states.includes('aria-busy="true"') && states.includes('className="sr-only">{label}'));
  for (const p of OWNED.slice(1, 6)) {
    const body = read(p);
    assert.ok(body.includes("LoadingState"), `${p}: loading skeleton`);
    assert.ok(body.includes("EmptyState"), `${p}: empty state`);
  }
  for (const p of ["src/components/StrategyChooser.tsx", "src/components/UniverseBrowser.tsx",
                   "src/components/HeroChart.tsx", "src/components/RiskActivity.tsx"]) {
    const body = read(p);
    assert.ok(body.includes("<ErrorBanner"), `${p}: error banner`);
    assert.ok(body.includes("onRetry={() => refetch()}"), `${p}: error retry wired`);
  }
  // No bare "Loading…" paragraph left in owned panels.
  for (const p of OWNED) {
    assert.ok(!/<p[^>]*>Loading/.test(read(p)), `${p}: bare loading text`);
  }
  const strat = read("src/components/StrategyChooser.tsx");
  assert.ok(strat.includes("data.strategies.length === 0"), "empty strategy list cannot crash on selected");
});

test("freshness: dated as-of/fetched stamps + refreshing + stale-on-error labels", () => {
  const uni = read("src/components/UniverseBrowser.tsx");
  assert.ok(uni.includes("new Date(data.as_of).toLocaleString()"), "universe stamp has date, not time only");
  assert.ok(uni.includes("Refreshing…") && uni.includes("it may be stale"));
  const port = read("src/components/PortfolioPanel.tsx");
  assert.ok(port.includes("Fetched from eToro at {new Date(data.fetched_at).toLocaleString()}"));
  assert.ok(port.includes("Refreshing…") && port.includes('aria-live="polite"'));
  const dash = read("src/components/Dashboard.tsx");
  assert.ok(dash.includes("Scan as of") && dash.includes("dateTime={scan.as_of}"),
    "overview shows scan freshness even when nothing is wrong");
  const chart = read("src/components/HeroChart.tsx");
  assert.ok(chart.includes("Refreshing…") && chart.includes("may be stale"));
  const risk = read("src/components/RiskActivity.tsx");
  assert.ok(risk.includes("Refreshing…") && risk.includes("may be stale"));
  assert.ok(risk.includes("<time dateTime={a.ts}"), "activity times are <time> with date");
});

test("focus + targets: rings on links/summaries/regions, 44px controls", () => {
  for (const p of OWNED) {
    for (const m of read(p).matchAll(/className=(?:"([^"]*)"|\{`([^`]*)`\})/g)) {
      const c = m[1] ?? m[2];
      if (c.includes("focus-visible:outline-none")) {
        assert.ok(c.includes("focus-visible:ring-2"), `${p}: outline removed without ring: ${c}`);
      }
    }
  }
  const dash = read("src/components/Dashboard.tsx");
  assert.ok(!/className="underline"/.test(dash), "no unringed plain underline links");
  assert.ok((dash.match(new RegExp(RING.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g")) ?? []).length >= 5);
  for (const p of ["src/components/HeroChart.tsx", "src/components/PortfolioPanel.tsx"]) {
    const body = read(p);
    assert.ok(body.includes(`min-h-11 cursor-pointer items-center rounded`), `${p}: summary target`);
    assert.ok(body.includes(`overflow-x-auto rounded-md ${RING}`), `${p}: scroll region ring`);
  }
  const uni = read("src/components/UniverseBrowser.tsx");
  assert.ok(uni.includes('id="universe-q"') && uni.includes("h-11 w-full min-w-0"), "search 44px");
  assert.ok(uni.includes("h-11 rounded-md border border-input bg-background"), "sort 44px");
  assert.ok(uni.includes("inline-flex min-h-11 items-center"), "symbol button 44px");
  assert.ok(read("src/components/AiPanel.tsx").includes("h-11 w-40"), "AI ticker input 44px");
});

test("tabular: counts, pagination, pending and cash lines use .tnum", () => {
  const uni = read("src/components/UniverseBrowser.tsx");
  assert.ok(uni.includes('<span className="tnum opacity-70">{data.counts[id].toLocaleString()}</span>'),
    "category counts tabular (and a real 0 count is shown, not hidden)");
  assert.ok(uni.includes("data?.counts[id] != null"), "zero count is data, not absence");
  assert.ok(uni.includes('<span className="tnum" aria-live="polite">Page {data.page}'), "pagination tabular");
  const port = read("src/components/PortfolioPanel.tsx");
  assert.ok(port.includes('className="tnum text-xs text-muted-foreground">{s.pendingOrders}'));
  assert.ok(port.includes('<caption className="sr-only">'), "positions table caption (UX-18 slice)");
  assert.ok(read("src/components/Dashboard.tsx").includes('className="tnum mt-2.5 text-sm'),
    "cash/positions line tabular");
});

test("review blockers: every market category is tabbable, arrows still move", () => {
  const uni = read("src/components/UniverseBrowser.tsx");
  assert.ok(!uni.includes("tabIndex={category === id ? 0 : -1}"),
    "roving tabindex removed: unselected categories stay in the tab order");
  assert.ok(uni.includes("Every category is its own Tab stop"));
  assert.ok(uni.includes("aria-pressed={category === id}"), "toggle-button semantics kept");
  assert.ok(uni.includes("onTabKeyDown"), "arrow-key movement kept as an enhancement");
});

test("review blockers: confirm flows return focus instead of dropping it", () => {
  const risk = read("src/components/RiskActivity.tsx");
  assert.ok(risk.includes("triggerRef.current?.focus()"), "kill-switch confirm returns focus to its trigger");
  assert.ok(risk.includes("onClick={closeConfirm}"), "cancel closes via the focus-returning path");
  assert.ok(risk.includes('e.key === "Escape" && !toggle.isPending'), "Escape closes the kill-switch confirm");
  assert.ok(risk.includes("if (confirmingOff) returnFocusRef.current = true"),
    "confirmed kill-switch-off also returns focus to the trigger");

  const portal = read("src/components/LoginPortal.tsx");
  assert.ok(portal.includes("disconnectTriggerRef.current?.focus()"),
    "disconnect cancel/Escape returns focus to the Disconnect button");
  assert.ok(portal.includes("signInRef.current?.focus()"),
    "successful disconnect moves focus to sign-in once it renders");
  assert.ok(portal.includes("onSuccess: disconnectConfirmed"), "both disconnect paths use it");
  assert.ok(portal.includes("onClick={closeConfirm}"), "cancel closes via the focus-returning path");

  const strat = read("src/components/StrategyChooser.tsx");
  assert.ok(strat.includes("selectedRef.current.focus()"),
    "choosing a strategy hands focus to the Selected badge that replaces the button");
  assert.ok(strat.includes("chooseRefs.current.get(id)?.focus()"),
    "a failed choice hands focus back to its Choose button");

  const paper = read("src/components/PaperTicket.tsx");
  assert.ok(paper.includes("resultRef.current?.focus()"),
    "recording hands focus to the result, not the disabled Record button");
});

test("review blockers: pending verdict/result are guarded by ticker", () => {
  const ai = read("src/components/AiPanel.tsx");
  assert.ok(ai.includes("if (d.ticker === t) setDecision(d)"),
    "only the verdict for the asked ticker is stored");
  assert.ok(ai.includes("decisionState?.ticker === ticker ? decisionState : null"),
    "a verdict resolving after a ticker change is never shown under the new ticker");
  assert.ok(ai.includes("{ask.variables ?? ticker}"),
    "pending text names the requested ticker, not the edited input");
  assert.ok(ai.includes("ask.isError && ask.variables === ticker"),
    "a stale error is not shown under a different ticker");

  const paper = read("src/components/PaperTicket.tsx");
  assert.ok(paper.includes("record.mutate({ ticker, side, amountEur: amt, confirm })"),
    "the ticket is snapshotted at click time");
  assert.ok(paper.includes("ticker: ticket.ticker"), "the result is tagged with its ticker");
  assert.ok(paper.includes("result && result.ticker === ticker"),
    "a result resolving after a ticker change is never shown for the new ticket");
});

test("review blockers: Evidence Stat puts its label first in the DOM", () => {
  const ev = read("src/components/EvidencePanel.tsx");
  const stat = ev.slice(ev.indexOf("function Stat"), ev.indexOf("function CountBar"));
  assert.ok(stat.indexOf("{label}") >= 0 && stat.indexOf("{label}") < stat.indexOf("{value}"),
    "label precedes value in DOM order, so AT reads meaning before number");
  assert.ok(!/order-[123]/.test(stat), "no flex order reversing DOM order");
});
