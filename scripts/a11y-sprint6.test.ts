// Sprint 6 slice D — UX/a11y regression tests for UniverseBrowser.
//
// 1. Sprint 5 gap (noted in a11y-labels-sprint5.test.ts): the sort
//    <select> kept the browser-default focus outline instead of the
//    focus-visible ring every text input uses — visible, but uneven.
//    Fixed here, and the keyboard-focusable table scroll region gets
//    the same ring, so every focusable element owned by this component
//    shows the same focus indicator (UX-15 slice, this component only;
//    target sizes and other components remain open under UX-15).
// 2. UX-18 (deferred): "Tables and allocation visuals: no captions,
//    duplicated representations, 3D tilt, scroll regions". Slice:
//    the universe table gains an sr-only <caption> (same precedent as
//    HeroChart's OHLCV caption) naming the page, match count, price
//    provenance and row action, so a screen-reader user gets that
//    context before the rows instead of only from pagination below.
//    Other tables/visuals remain open under UX-18.
//
// Static source reads, following a11y-labels-sprint5.test.ts. This is
// not a substitute for rendered axe/keyboard tests (TEST-02 remainder).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const root = new URL("../", import.meta.url);
const body = readFileSync(new URL("src/components/UniverseBrowser.tsx", root), "utf8");
const flat = body.replace(/\s+/g, " ");
const RING = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** First className="…" at or after `marker`, within the same tag area. */
function classAfter(marker: string): string {
  const at = body.indexOf(marker);
  assert.ok(at >= 0, `marker not found: ${marker}`);
  const m = body.slice(at, at + 900).match(/className="([^"]*)"/);
  assert.ok(m, `no className after: ${marker}`);
  return m[1];
}

test("UX-15 slice: sort select has the same focus ring as the search input", () => {
  // The sort label is visible now ("Sort this page"), not sr-only: a
  // sighted user gets the same name a screen reader does.
  assert.ok(body.includes('<label htmlFor="universe-sort" className="mb-1 block text-xs font-medium">'));
  assert.ok(flat.includes("Sort this page"));
  assert.ok(classAfter('id="universe-sort"').includes(RING), "sort select missing focus ring");
  assert.ok(classAfter('id="universe-q"').includes(RING), "search input missing focus ring");
  // Same height as the search input beside it — one control row, one size
  // (h-11 = 44px target since Sprint 7, UX-15).
  assert.ok(classAfter('id="universe-sort"').includes("h-11"));
  assert.ok(classAfter('id="universe-q"').includes("h-11"));
});

test("UX-15 slice: no focusable element in UniverseBrowser drops its outline without the ring", () => {
  const classNames = [...body.matchAll(/className="([^"]*)"/g)].map((m) => m[1]);
  const ringed = classNames.filter((c) => c.includes(RING));
  // Search input, sort select, table scroll region, symbol button.
  // (Category/pagination/Search/Clear are the shared Button primitive,
  // whose ring is pinned in a11y-labels-sprint5.test.ts.)
  assert.ok(ringed.length >= 4, `expected >=4 ringed controls, got ${ringed.length}`);
  for (const c of classNames) {
    if (c.includes("focus-visible:outline-none")) {
      assert.ok(c.includes("focus-visible:ring-2"), `outline removed without ring: ${c}`);
    }
  }
  const region = body.match(/className="([^"]*)"\s+tabIndex=\{0\}\s+role="region"\s+aria-label="Market universe table"/);
  assert.ok(region?.[1].includes(RING), "keyboard-focusable table scroll region missing focus ring");
  assert.ok(flat.includes('tabIndex={0} role="region" aria-label="Market universe table"'));
  assert.ok(!/tabIndex=\{[1-9]/.test(body), "positive tabIndex breaks natural tab order");
});

test("UX-18 slice: universe table has an sr-only caption with page, count, provenance, action", () => {
  const captionAt = body.indexOf("<caption");
  const theadAt = body.indexOf("<thead");
  assert.ok(captionAt >= 0, "table caption missing");
  assert.ok(captionAt < theadAt, "caption must be the table's first child, before <thead>");
  assert.ok(classAfter("<caption").includes("sr-only"), "caption stays screen-reader-only (no visual duplicate)");
  for (const needle of [
    "Market symbols, page {data.page} of {data.pages}",
    "{data.total.toLocaleString()} matching symbols",
    "Prices are delayed closes from Yahoo Finance.",
    "Activate a symbol to open its decision page.",
  ]) {
    assert.ok(flat.includes(needle), `caption must contain: ${needle}`);
  }
  // Column headers keep their scope so the caption complements, not replaces, them.
  assert.equal((body.match(/<th scope="col"/g) ?? []).length, 8, "all 8 column headers scoped");
});
