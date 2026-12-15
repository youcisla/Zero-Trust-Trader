// Evidence Desk redesign checks: theme identity, typography, helper move,
// shell structure, page primitives and removal of the journey layer.
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { validatedConnectionAccount } from "../src/lib/connection-account.ts";

const root = new URL("../", import.meta.url);
const read = (rel: string) => readFileSync(new URL(rel, root), "utf8");

function srcFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...srcFiles(full));
    else if (/\.(tsx?|css)$/.test(name)) out.push(full);
  }
  return out;
}

test("tokens: warm light and slate dark neutrals, cobalt accent, no teal accent left", () => {
  const css = read("src/app/globals.css");
  const accentHues = [...css.matchAll(/--accent:\s*oklch\([^)]*\s(\d+)\)/g)].map((m) => m[1]);
  assert.ok(accentHues.length >= 2, "accent defined in light and dark");
  assert.ok(accentHues.every((h) => h === "255"), "accent hue is cobalt 255");
  assert.ok(!/--accent:\s*oklch\([^)]*\s175\)/.test(css), "no teal accent remains");
  assert.match(css, /--background:\s*oklch\([^)]*\s85\)/);
  assert.match(css, /--background:\s*oklch\([^)]*\s255\)/);
  for (const token of ["--background", "--foreground", "--surface", "--surface-raised", "--border-strong", "--accent"]) {
    assert.ok(css.includes(`${token}:`), `token ${token} exists`);
  }
});

test("fonts: IBM Plex Sans and Mono replace Inter", () => {
  const layout = read("src/app/layout.tsx");
  assert.match(layout, /IBM_Plex_Sans/);
  assert.match(layout, /IBM_Plex_Mono/);
  assert.match(layout, /--font-plex-sans/);
  assert.match(layout, /--font-plex-mono/);
  assert.ok(!/\bInter\b/.test(layout), "Inter import removed");
  const css = read("src/app/globals.css");
  assert.match(css, /--font-sans:\s*var\(--font-plex-sans\)/);
  assert.match(css, /--font-mono:\s*var\(--font-plex-mono\)/);
});

test("connection account helper moved to src/lib and keeps validation rules", () => {
  assert.ok(existsSync(new URL("src/lib/connection-account.ts", root)));
  assert.equal(validatedConnectionAccount(undefined).account, null);
  assert.deepEqual(
    validatedConnectionAccount({ connected: false } as never),
    { account: null, mismatch: false },
  );
  assert.deepEqual(
    validatedConnectionAccount({ connected: true, connection_account: "real", account: "real" } as never),
    { account: "real", mismatch: false },
  );
  assert.deepEqual(
    validatedConnectionAccount({ connected: true, connection_account: "real", account: "demo" } as never),
    { account: null, mismatch: true },
  );
});

test("primitives exist and export the shared components", () => {
  const files: [string, string[]][] = [
    ["src/components/ui/page-header.tsx", ["PageHeader"]],
    ["src/components/ui/section-header.tsx", ["SectionHeader"]],
    ["src/components/ui/stat.tsx", ["Stat"]],
    ["src/components/ui/status-pill.tsx", ["StatusPill"]],
  ];
  for (const [rel, names] of files) {
    const body = read(rel);
    for (const name of names) assert.ok(body.includes(`export function ${name}`), `${rel} exports ${name}`);
  }
});

test("journey layer removed across src", () => {
  const files = srcFiles(new URL("src", root).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
  const offenders = files.filter((f) => {
    const body = readFileSync(f, "utf8");
    return /import .*(JourneyBar|JourneySteps|BeforeAuthPanel|AfterAuthChecklist)/.test(body);
  });
  assert.deepEqual(offenders, []);
  assert.ok(!existsSync(new URL("src/components/JourneyBar.tsx", root)));
  const dash = read("src/components/Dashboard.tsx");
  assert.ok(!dash.includes("UniverseOrb"), "Today no longer renders the 3D orb");
  assert.ok(!dash.includes("BeforeAuthPanel"));
});

test("shell: rail nav, status strip and exact account labels", () => {
  const shell = read("src/components/AppShell.tsx");
  assert.match(shell, /import \{ StatusStrip \}/);
  assert.match(shell, /<StatusStrip/);
  assert.match(shell, /aria-label="Main"/);
  for (const label of ["Today", "Markets", "Decide", "Portfolio", "Track record", "Safety"]) {
    assert.ok(shell.includes(`"${label}"`), `nav label ${label}`);
  }
  const strip = read("src/components/StatusStrip.tsx");
  for (const label of ["Real account · read-only", "Demo account · optional", "Paper trading · no real orders"]) {
    assert.ok(shell.includes(label) || strip.includes(label), `label present: ${label}`);
  }
  assert.match(strip, /Not connected/);
});

test("pages use the shared header and Evidence Desk hierarchy", () => {
  const dash = read("src/components/Dashboard.tsx");
  assert.match(dash, /PageHeader/);
  assert.match(dash, /title="Today"/);
  const order = ["home-answer", "home-attention"];
  let last = -1;
  for (const id of order) {
    const at = dash.indexOf(id);
    assert.ok(at > last, `${id} appears in expected order`);
    last = at;
  }
  assert.ok(!dash.includes("Explore BTCUSD"));
  assert.match(read("src/app/(app)/markets/MarketsClient.tsx"), /PageHeader/);
  assert.match(read("src/app/(app)/decide/[symbol]/DecideClient.tsx"), /PageHeader/);
  assert.match(read("src/app/(app)/portfolio/PortfolioClient.tsx"), /PageHeader/);
  assert.match(read("src/app/(app)/evidence/EvidenceClient.tsx"), /PageHeader/);
  assert.match(read("src/app/(app)/risk/RiskClient.tsx"), /PageHeader/);
});

test("Decide keeps fail-closed safety copy and paper separation", () => {
  const decide = read("src/app/(app)/decide/[symbol]/DecideClient.tsx") + read("src/components/PaperTicket.tsx");
  assert.match(decide, /Risk veto/i);
  assert.ok(decide.includes("Paper trading · no real orders") || decide.includes("Paper ticket"));
});

test("copy pass: removed marketing and journey phrasing from UI sources", () => {
  const files = srcFiles(new URL("src/components", root).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
  for (const f of files) {
    if (f.includes("Journey")) continue;
    const body = readFileSync(f, "utf8");
    assert.ok(!/Explore BTCUSD/.test(body), `${f}: no marketing hero CTA`);
  }
});
