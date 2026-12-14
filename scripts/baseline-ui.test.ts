// ibelick baseline-ui / fixing-motion-performance / fixing-metadata pass:
// dynamic viewport height, compositor-only bar motion, safe-area mobile
// nav, and one consistent metadata shape per page. Static source reads
// (following ui-sprint7.test.ts) plus the pure pageMetadata helper.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { pageMetadata } from "../src/lib/page-metadata";

const root = new URL("../", import.meta.url);
const read = (p: string) => readFileSync(new URL(p, root), "utf8");

function uiSources(dir = "src"): string[] {
  return readdirSync(new URL(dir, root), { withFileTypes: true }).flatMap((e) => {
    const p = `${dir}/${e.name}`;
    if (e.isDirectory()) return uiSources(p);
    return /\.(tsx|css)$/.test(e.name) ? [p] : [];
  });
}
const SOURCES = uiSources();

test("baseline-ui: min-h-dvh everywhere, no min-h-screen / vh heights left", () => {
  for (const p of SOURCES) {
    const body = read(p);
    assert.ok(!body.includes("min-h-screen"), `${p}: min-h-screen jumps when mobile chrome shows/hides`);
    assert.ok(!/h-\[70vh\]|10vh/.test(body), `${p}: vh height should be dvh`);
  }
  for (const p of ["src/components/AppShell.tsx", "src/app/login/page.tsx", "src/app/error.tsx"]) {
    assert.ok(read(p).includes("min-h-dvh"), `${p}: min-h-dvh`);
  }
});

test("fixing-motion: no width animation; fill bars are scaleX origin-left, <=200ms", () => {
  for (const p of SOURCES) {
    const body = read(p);
    assert.ok(!body.includes("transition-[width]"), `${p}: animating width forces layout every frame`);
    assert.ok(!/duration-(300|500|700|1000)/.test(body), `${p}: UI transition over 200ms`);
  }
  // Single-fill bars (track + fill) animate transform only.
  const fills: [string, number][] = [
    ["src/components/StrategyChooser.tsx", 2],
    ["src/components/SetupChecklist.tsx", 1],
    ["src/components/UniverseOrb.tsx", 1],
    ["src/components/EvidencePanel.tsx", 3],
  ];
  for (const [p, n] of fills) {
    const body = read(p);
    assert.equal(body.match(/origin-left/g)?.length, n, `${p}: ${n} origin-left fill bar(s)`);
    assert.equal(body.match(/scaleX\(/g)?.length, n, `${p}: ${n} scaleX fill(s)`);
    assert.ok(body.includes("duration-200"), `${p}: bar motion capped at 200ms`);
    assert.ok(body.includes("motion-reduce:transition-none") || body.includes("motion-safe:transition-transform"),
      `${p}: reduced-motion users get no bar sweep`);
  }
  // Segmented bars: segment width IS the layout, so no animation at all
  // rather than a width transition or overlapping scaleX segments.
  assert.ok(read("src/components/PortfolioPanel.tsx").includes("className={ALLOC_COLORS[i % ALLOC_COLORS.length]}"),
    "allocation segments carry no transition class");
  for (const seg of ['className="bg-up"', 'className="bg-warn"', 'className="bg-down"']) {
    assert.ok(read("src/components/AiPanel.tsx").includes(seg), `gate segment ${seg} has no transition`);
  }
});

test("baseline-ui: fixed mobile nav respects safe-area insets", () => {
  const shell = read("src/components/AppShell.tsx");
  for (const inset of ["safe-area-inset-bottom", "safe-area-inset-left", "safe-area-inset-right", "safe-area-inset-top"]) {
    assert.ok(shell.includes(`env(${inset})`), `AppShell: env(${inset})`);
  }
  // Content padding grows with the inset the fixed nav occupies.
  assert.ok(shell.includes("pb-[calc(7rem+env(safe-area-inset-bottom))]"), "main clears nav + home indicator");
  // env() insets are 0 unless the viewport opts into cover; zoom stays on.
  const layout = read("src/app/layout.tsx");
  assert.ok(layout.includes('viewportFit: "cover"'), "viewport-fit=cover enables safe-area insets");
  assert.ok(!/maximumScale|userScalable/.test(layout), "zoom must not be disabled");
  assert.ok(read("src/app/globals.css").includes("calc(5rem + env(safe-area-inset-bottom))"),
    "scroll padding clears the mobile nav");
});

test("fixing-metadata: title/description mirror into OG/Twitter, canonical is the page path", () => {
  const m = pageMetadata({ title: "T — Zero-Trust Trader", description: "D.", path: "/markets" });
  assert.equal(m.title, "T — Zero-Trust Trader");
  assert.equal(m.description, "D.");
  assert.deepEqual(m.alternates, { canonical: "/markets" });
  const og = m.openGraph as { title?: string; description?: string; url?: string; siteName?: string };
  assert.equal(og.title, m.title);
  assert.equal(og.description, m.description);
  assert.equal(og.url, "/markets");
  assert.equal(og.siteName, "Zero-Trust Trader");
  const tw = m.twitter as { card?: string; title?: string; description?: string };
  assert.equal(tw.card, "summary_large_image");
  assert.equal(tw.title, m.title);
  assert.equal(tw.description, m.description);
  const ogImages = (m.openGraph as { images?: { url: string }[] }).images;
  assert.equal(ogImages?.[0]?.url, "/opengraph-image", "share image survives page-level openGraph");
  assert.deepEqual((m.twitter as { images?: string[] }).images, ["/opengraph-image"]);
});

test("fixing-metadata: every page states its own canonical; no invented JSON-LD", () => {
  const pages: [string, string][] = [
    ["src/app/(app)/page.tsx", 'path: "/"'],
    ["src/app/(app)/markets/page.tsx", 'path: "/markets"'],
    ["src/app/(app)/portfolio/page.tsx", 'path: "/portfolio"'],
    ["src/app/(app)/evidence/page.tsx", 'path: "/evidence"'],
    ["src/app/(app)/risk/page.tsx", 'path: "/risk"'],
    ["src/app/(app)/privacy/page.tsx", 'path: "/privacy"'],
    ["src/app/(app)/terms/page.tsx", 'path: "/terms"'],
    ["src/app/(app)/mentions-legales/page.tsx", 'path: "/mentions-legales"'],
    ["src/app/login/page.tsx", 'path: "/login"'],
    ["src/app/(app)/decide/[symbol]/page.tsx", "path: `/decide/${encodeURIComponent(clean)}`"],
  ];
  for (const [p, canonical] of pages) {
    const body = read(p);
    assert.ok(body.includes("pageMetadata({"), `${p}: uses the shared metadata shape`);
    assert.ok(body.includes(canonical), `${p}: canonical ${canonical}`);
    assert.ok(body.includes("description:"), `${p}: own description, not the root one`);
    // Safety labels survive in every description that carries them.
    if (!p.includes("privacy") && !p.includes("mentions")) {
      assert.ok(/no real orders/i.test(body), `${p}: paper/no-real-orders label preserved`);
    }
  }
  for (const p of SOURCES) {
    assert.ok(!read(p).includes("application/ld+json"), `${p}: no invented JSON-LD`);
  }
});

test("empty states: each one names the next action", () => {
  const strat = read("src/components/StrategyChooser.tsx");
  assert.ok(strat.includes("Try loading strategies again"), "empty strategy list offers a retry");
  assert.ok(strat.includes("Browse the catalogue above"), "empty momentum list points at the catalogue");
  const news = read("src/components/NewsFeed.tsx");
  assert.ok(news.includes("Check for headlines again"), "empty headlines offer a recheck");
  const portfolio = read("src/components/PortfolioPanel.tsx");
  assert.ok(portfolio.includes("browse markets and record a paper trade"), "no positions points at a paper trade");
  assert.ok(read("src/components/UniverseOrb.tsx").includes("the catalogue on the Markets page still works"),
    "unavailable catalogue counts point at Markets");
});
