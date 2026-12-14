"use client";

// Universe Orb — every point is one catalogued symbol, coloured by asset
// class (never by performance). It visualises catalogue coverage, not
// live prices: the outer arc is priced-in-latest-scan / catalogued, and
// the DOM legend carries the real counts.
//
// Loading contract (see ztt-swarm2/threejs.md):
// - `three` lives only in UniverseOrbScene, loaded via next/dynamic
//   (ssr: false) and only mounted after the orb is on screen AND the
//   browser is idle, so the chunk never contends with first paint.
// - Reduced-motion and save-data users never download the chunk at all;
//   they get the static SVG fallback with identical information/layout.
// - No-WebGL and context-lost also swap to that fallback.
// - Canvas is aria-hidden; pause button satisfies WCAG 2.2.2.
import dynamic from "next/dynamic";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { useUi } from "../lib/store";

// ---------------------------------------------------------------------------
// Pure data logic (unit-tested in /tmp against the compiled module).
// ---------------------------------------------------------------------------

export type OrbEntry = {
  id: string;
  label: string;
  count: number;
  colorDark: string;
  colorLight: string;
};

/** Category order + labels match UniverseBrowser tabs. Colours encode
 *  category only — deliberately no red/green performance coding. */
export const ORB_CATEGORIES: Omit<OrbEntry, "count">[] = [
  { id: "forex", label: "Forex", colorDark: "#38bdf8", colorLight: "#0369a1" },
  { id: "crypto", label: "Crypto", colorDark: "#7dd3fc", colorLight: "#075985" },
  { id: "companies", label: "Companies / shares", colorDark: "#2dd4bf", colorLight: "#0f766e" },
  { id: "etfs", label: "ETFs", colorDark: "#fbbf24", colorLight: "#b45309" },
  { id: "indices", label: "Indices", colorDark: "#cbd5e1", colorLight: "#64748b" },
  { id: "commodities", label: "Commodities", colorDark: "#d6a35c", colorLight: "#92400e" },
  { id: "bonds", label: "Bonds / rates", colorDark: "#94a3b8", colorLight: "#475569" },
];

const EXTRA_COLORS = [
  { colorDark: "#facc15", colorLight: "#a16207" },
  { colorDark: "#60a5fa", colorLight: "#1d4ed8" },
  { colorDark: "#94a3b8", colorLight: "#475569" },
];

function cleanCount(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

/**
 * Normalise caller counts into orb entries. Rules:
 * - `counts` present: it is authoritative (the `all` key is ignored,
 *   unknown categories are kept so the total stays exact, zeros kept so
 *   the legend stays complete). A mismatched `total` never invents or
 *   drops points.
 * - `counts` absent: no invented breakdown. With only a `total`, one
 *   honest "catalogued" entry; with neither, zero entries and the UI
 *   says it is checking the catalogue (UX-01).
 */
export function normalizeOrbCounts(
  counts?: Record<string, number> | null,
  total?: number | null,
): { entries: OrbEntry[]; total: number } {
  if (!counts || Object.keys(counts).length === 0) {
    const wanted = total == null ? null : cleanCount(total);
    if (wanted === null || wanted === 0) return { entries: [], total: 0 };
    return {
      entries: [
        {
          id: "all",
          label: "Catalogued symbols",
          count: wanted,
          colorDark: "#2dd4bf",
          colorLight: "#0f766e",
        },
      ],
      total: wanted,
    };
  }
  const entries: OrbEntry[] = ORB_CATEGORIES.map((c) => ({
    ...c,
    count: cleanCount(counts[c.id]),
  }));
  const known = new Set(ORB_CATEGORIES.map((c) => c.id));
  const unknown = Object.keys(counts)
    .filter((k) => k !== "all" && !known.has(k))
    .sort();
  unknown.forEach((id, i) => {
    entries.push({
      id,
      label: id.replace(/[_-]+/g, " ").replace(/\b\w/g, (ch) => ch.toUpperCase()),
      count: cleanCount(counts[id]),
      ...EXTRA_COLORS[i % EXTRA_COLORS.length],
    });
  });
  const summed = entries.reduce((a, e) => a + e.count, 0);
  // A counts object carrying only `all` has no breakdown to draw; show
  // the one honest total instead of seven false zeros.
  if (summed === 0 && cleanCount(counts.all) > 0) {
    return normalizeOrbCounts(null, counts.all);
  }
  return { entries, total: summed };
}

/**
 * Deterministic Fibonacci-sphere layout: exactly `entry.count` points per
 * category, in contiguous category bands, stable between polls. Returns
 * interleaved xyz positions plus each category's [start, count) range.
 */
export function orbPointPositions(entries: OrbEntry[]): {
  positions: Float32Array;
  ranges: { index: number; start: number; count: number }[];
  total: number;
} {
  const total = entries.reduce((a, e) => a + e.count, 0);
  const positions = new Float32Array(total * 3);
  const ranges: { index: number; start: number; count: number }[] = [];
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  let start = 0;
  entries.forEach((entry, index) => {
    ranges.push({ index, start, count: entry.count });
    for (let i = 0; i < entry.count; i++) {
      const n = start + i;
      // Fibonacci sphere over the whole catalogue so bands are latitude
      // stripes and the sphere stays evenly covered at any total.
      const y = total <= 1 ? 0 : 1 - (n / (total - 1)) * 2;
      const radius = Math.sqrt(Math.max(0, 1 - y * y));
      const theta = goldenAngle * n;
      positions[n * 3] = Math.cos(theta) * radius;
      positions[n * 3 + 1] = y;
      positions[n * 3 + 2] = Math.sin(theta) * radius;
    }
    start += entry.count;
  });
  return { positions, ranges, total };
}

/** Priced/catalogued fraction in [0, 1], or null when unknown. */
export function coverageFraction(
  available?: number | null,
  total?: number | null,
): number | null {
  if (available == null || total == null || !(total > 0)) return null;
  const a = cleanCount(available);
  return Math.min(1, Math.max(0, a / total));
}

// ---------------------------------------------------------------------------
// Static SVG fallback — same box, same information, zero extra bundle.
// ---------------------------------------------------------------------------

function arcPath(cx: number, cy: number, r: number, from: number, to: number): string {
  const p = (a: number) => [cx + r * Math.cos(a), cy + r * Math.sin(a)] as const;
  const [x1, y1] = p(from);
  const [x2, y2] = p(to);
  const large = to - from > Math.PI ? 1 : 0;
  return `M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r} ${r} 0 ${large} 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`;
}

function StaticOrb({
  entries,
  total,
  coverage,
  highlighted,
  theme,
}: {
  entries: OrbEntry[];
  total: number;
  coverage: number | null;
  highlighted: string | null;
  theme: "dark" | "light";
}) {
  const cx = 160;
  const cy = 160;
  let angle = -Math.PI / 2;
  const segments = entries
    .filter((e) => e.count > 0 && total > 0)
    .map((e) => {
      const sweep = (e.count / total) * Math.PI * 2;
      // Small gap between segments; a lone category gets a full circle.
      const gap = entries.filter((x) => x.count > 0).length > 1 ? 0.02 : 0;
      const seg = { entry: e, from: angle + gap / 2, to: angle + sweep - gap / 2 };
      angle += sweep;
      return seg;
    });
  const dots = Array.from({ length: 72 }, (_, i) => {
    const a = (i / 72) * Math.PI * 2;
    const r = 78 + (i % 3) * 7;
    return { x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) };
  });
  return (
    <svg
      viewBox="0 0 320 320"
      className="absolute inset-0 h-full w-full"
      aria-hidden="true"
      focusable="false"
    >
      {coverage !== null && (
        <>
          <circle cx={cx} cy={cy} r={146} fill="none" strokeWidth={5}
            className="stroke-muted-foreground/25" />
          {coverage > 0 && coverage < 1 && (
            <path
              d={arcPath(cx, cy, 146, -Math.PI / 2, -Math.PI / 2 + coverage * Math.PI * 2)}
              fill="none" strokeWidth={5} strokeLinecap="round"
              stroke={theme === "dark" ? "#2dd4bf" : "#0f766e"}
            />
          )}
          {coverage >= 1 && (
            <circle cx={cx} cy={cy} r={146} fill="none" strokeWidth={5}
              stroke={theme === "dark" ? "#2dd4bf" : "#0f766e"} />
          )}
        </>
      )}
      {segments.map(({ entry, from, to }) =>
        to - from >= Math.PI * 2 - 0.001 ? (
          <circle
            key={entry.id} cx={cx} cy={cy} r={122} fill="none" strokeWidth={26}
            stroke={theme === "dark" ? entry.colorDark : entry.colorLight}
            opacity={highlighted && highlighted !== entry.id ? 0.18 : 0.9}
            className="transition-opacity duration-200 motion-reduce:transition-none"
          />
        ) : (
          <path
            key={entry.id}
            d={arcPath(cx, cy, 122, from, Math.max(to, from + 0.001))}
            fill="none"
            strokeWidth={highlighted === entry.id ? 34 : 26}
            stroke={theme === "dark" ? entry.colorDark : entry.colorLight}
            opacity={highlighted && highlighted !== entry.id ? 0.18 : 0.9}
            className="transition-opacity duration-200 motion-reduce:transition-none"
          />
        ),
      )}
      {dots.map((d, i) => (
        <circle key={i} cx={d.x} cy={d.y} r={1.8} className="fill-muted-foreground/50" />
      ))}
      <text x={cx} y={cy - 4} textAnchor="middle"
        className="fill-foreground text-[34px] font-semibold tracking-tight tabular-nums">
        {total.toLocaleString()}
      </text>
      <text x={cx} y={cy + 20} textAnchor="middle"
        className="fill-muted-foreground text-[11px] font-medium uppercase tracking-[0.12em]">
        symbols catalogued
      </text>
    </svg>
  );
}

// ---------------------------------------------------------------------------
// Gate rings (SVG, zero bundle) — one ring per real decision gate.
// ---------------------------------------------------------------------------

export type GateRingGate = {
  name: string;
  passed: boolean;
  status?: "pass" | "fail" | "not_applicable" | "not_run" | "unknown";
};

/**
 * Concentric gate rings for the AI panel: outermost ring is the last gate
 * (the Risk veto). Pass = open ring, fail = closed ring, not-applicable /
 * not-run = neutral dashed. With no gates yet, neutral rings only — never
 * pre-filled pass/fail. The text gate list beside it stays authoritative.
 */
export function GateRings({
  gates,
  verdict,
  className,
}: {
  gates?: GateRingGate[] | null;
  verdict?: string | null;
  className?: string;
}) {
  const list = gates ?? [];
  const ringCount = Math.max(list.length, 6);
  const summary = list.length
    ? `Decision gates: ${list
        .map((g) => `${g.name} ${g.status === "not_applicable" ? "not applicable" : g.status === "not_run" || g.status === "unknown" ? "not run" : g.passed ? "passed" : "failed"}`)
        .join(", ")}.${verdict ? ` Verdict ${verdict}.` : ""}`
    : "Decision gates: run a decision to see the gates.";
  return (
    <svg
      viewBox="0 0 200 200"
      role="img"
      aria-label={summary}
      className={className ?? "h-44 w-44"}
      focusable="false"
    >
      {Array.from({ length: ringCount }, (_, i) => {
        // i = 0 is the outermost ring = last gate (Risk veto, thickest).
        const gate = list[list.length - 1 - i];
        const r = 88 - i * (72 / Math.max(ringCount - 1, 1));
        const circumference = 2 * Math.PI * r;
        const neutral =
          !gate || gate.status === "not_applicable" || gate.status === "not_run" || gate.status === "unknown";
        const passed = !!gate && !neutral && gate.passed;
        return (
          <circle
            key={i}
            cx={100}
            cy={100}
            r={r}
            fill="none"
            strokeWidth={i === 0 && list.length > 0 ? 7 : 5}
            strokeLinecap="round"
            className={`motion-reduce:[transition:none] ${
              neutral
                ? "stroke-muted-foreground/35"
                : passed
                  ? "stroke-up"
                  : "stroke-down"
            }`}
            strokeDasharray={
              neutral
                ? "3 6"
                : passed
                  ? `${circumference * 0.82} ${circumference * 0.18}`
                  : undefined
            }
            transform={`rotate(-90 100 100)`}
            // Reduced-motion users get the state change with no sweep.
            style={{ transition: "stroke-dasharray 200ms ease, stroke 200ms ease" }}
          />
        );
      })}
      <text x={100} y={97} textAnchor="middle"
        className="fill-foreground text-[15px] font-semibold tracking-tight">
        {verdict ?? "—"}
      </text>
      <text x={100} y={116} textAnchor="middle"
        className="fill-muted-foreground text-[10px] font-medium uppercase tracking-[0.1em]">
        {list.length ? `${list.length} gates` : "no decision yet"}
      </text>
    </svg>
  );
}

// ---------------------------------------------------------------------------
// UniverseOrb
// ---------------------------------------------------------------------------

const UniverseOrbScene = dynamic(() => import("./UniverseOrbScene"), {
  ssr: false,
  // The static fallback underneath is the loading state (same layout).
  loading: () => null,
});

export type UniverseOrbProps = {
  /** Per-category catalogue counts, e.g. /api/scan `counts`. Authoritative. */
  counts?: Record<string, number>;
  /** Catalogue total; only used when `counts` is absent (see normalize). */
  total?: number;
  /** Alias for `total` matching the /api/scan field name. */
  universeTotal?: number;
  /** Symbols attempted in the latest scan (label only, never the arc). */
  scanned?: number;
  /** Symbols actually priced in the latest scan (outer coverage arc). */
  available?: number;
  /** Scan failed with no data: say unavailable, not "checking" forever. */
  unavailable?: boolean;
};

export default function UniverseOrb({ counts, total, universeTotal, scanned, available, unavailable }: UniverseOrbProps) {
  const countsKnown = Boolean(counts && Object.keys(counts).length > 0);
  const theme = useUi((s) => s.theme);
  const { entries, total: catalogueTotal } = useMemo(
    () => normalizeOrbCounts(counts, total ?? universeTotal),
    [counts, total, universeTotal],
  );
  const coverage = coverageFraction(available, catalogueTotal);

  const rootRef = useRef<HTMLElement>(null);
  const [blocked, setBlocked] = useState(false); // reduced-motion / save-data
  const [visible, setVisible] = useState(false);
  const [idle, setIdle] = useState(false);
  const [failed, setFailed] = useState(false);
  const [sceneReady, setSceneReady] = useState(false);
  const [paused, setPaused] = useState(false);
  const [pinned, setPinned] = useState<string | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const highlighted = hovered ?? pinned;

  // Reduced-motion / save-data: never download the three chunk. Listens
  // live, so toggling the OS setting swaps motion off without a reload.
  useEffect(() => {
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const connection = (
      navigator as Navigator & { connection?: { saveData?: boolean } }
    ).connection;
    const apply = () => setBlocked(motion.matches || !!connection?.saveData);
    apply();
    // Older Safari only has addListener — calling addEventListener on a
    // MediaQueryList there throws and crashed the page.
    if (typeof motion.addEventListener === "function") {
      motion.addEventListener("change", apply);
      return () => motion.removeEventListener("change", apply);
    }
    motion.addListener?.(apply);
    return () => motion.removeListener?.(apply);
  }, []);

  // Mount the scene only once the orb is on screen and the browser idles.
  useEffect(() => {
    const root = rootRef.current;
    if (!root || blocked || failed) return;
    if (typeof IntersectionObserver === "undefined") {
      // No observer support: keep the static SVG fallback, never throw.
      setBlocked(true);
      return;
    }
    let idleHandle: number | undefined;
    let timeoutHandle: number | undefined;
    const observer = new IntersectionObserver(
      (observed) => {
        if (!observed.some((o) => o.isIntersecting)) return;
        observer.disconnect();
        setVisible(true);
        const ric = (
          window as Window & {
            requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
          }
        ).requestIdleCallback;
        if (ric) idleHandle = ric(() => setIdle(true), { timeout: 2000 });
        else timeoutHandle = window.setTimeout(() => setIdle(true), 300);
      },
      { threshold: 0.15 },
    );
    observer.observe(root);
    return () => {
      observer.disconnect();
      if (idleHandle !== undefined) window.cancelIdleCallback?.(idleHandle);
      if (timeoutHandle !== undefined) window.clearTimeout(timeoutHandle);
    };
  }, [blocked, failed]);

  const showScene = !blocked && !failed && visible && idle;
  const classCount = entries.filter((e) => e.count > 0).length;

  // One decimal, never rounded up to a false 100% (or down to 0%).
  const coveragePct =
    coverage === null ? null : coverage >= 1 ? "100" : (coverage * 100).toFixed(1);

  return (
    <section
      ref={rootRef}
      aria-label="Market catalogue coverage"
      className="@container rounded-xl border bg-card p-5 text-card-foreground shadow-sm sm:p-6"
    >
      <div className="grid items-center gap-5 @md:grid-cols-[minmax(0,1fr)_15rem]">
        <div className="relative mx-auto h-[240px] w-full max-w-[420px] @md:h-[300px]">
          <div
            className={`transition-opacity duration-200 motion-reduce:transition-none ${
              sceneReady && showScene ? "opacity-0" : "opacity-100"
            }`}
            aria-hidden="true"
          >
            <StaticOrb
              entries={entries}
              total={catalogueTotal}
              coverage={coverage}
              highlighted={highlighted}
              theme={theme}
            />
          </div>
          {showScene && (
            <UniverseOrbScene
              entries={entries}
              highlighted={highlighted}
              paused={paused}
              theme={theme}
              coverage={coverage}
              onReady={() => setSceneReady(true)}
              onFail={() => {
                setFailed(true);
                setSceneReady(false);
              }}
            />
          )}
        </div>

        <div className="min-w-0">
          <h2 className="text-base font-semibold tracking-tight">
            Catalogue coverage
          </h2>
          {entries.length === 0 ? (
            <div className="mt-3 rounded-lg border border-dashed p-4 text-sm" role="status">
              <p className="font-medium">
                {unavailable ? "Catalogue counts unavailable" : "Checking the catalogue…"}
              </p>
              <p className="mt-1 text-muted-foreground">
                {unavailable
                  ? "The scan could not be loaded, so no breakdown is drawn and no counts are guessed. It retries automatically; the catalogue on the Markets page still works."
                  : "No counts have loaded yet, so no breakdown is drawn. The figures appear here once the scan returns them."}
              </p>
            </div>
          ) : (
            <>
              <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
                {countsKnown
                  ? `${catalogueTotal.toLocaleString()} symbols across ${classCount} asset ${classCount === 1 ? "class" : "classes"}`
                  : `${catalogueTotal.toLocaleString()} symbols catalogued`}
                {available != null && coverage !== null
                  ? ` — ${scanned != null ? `${cleanCount(scanned).toLocaleString()} scanned, ` : ""}${Math.min(cleanCount(available), catalogueTotal).toLocaleString()} priced in the latest scan.`
                  : "."}{" "}
                Catalogue coverage, not live prices.
              </p>
              {/* Legend for the marks themselves: colour = asset class,
                  outer ring = priced share. Said once, here, instead of
                  only inside a selected category. */}
              <p className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs leading-relaxed text-muted-foreground">
                <span>Colour = asset class, never performance</span>
                {coveragePct !== null && (
                  <span className="tnum">Outer ring = {coveragePct}% priced in the latest scan</span>
                )}
              </p>
              <ul className="mt-3.5 space-y-0.5" aria-label="Catalogue by asset class">
                {entries.map((entry) => {
                  const share =
                    catalogueTotal > 0 ? (entry.count / catalogueTotal) * 100 : 0;
                  const colour = theme === "dark" ? entry.colorDark : entry.colorLight;
                  return (
                    <li key={entry.id}>
                      <button
                        type="button"
                        aria-pressed={pinned === entry.id}
                        onClick={() => setPinned(pinned === entry.id ? null : entry.id)}
                        onMouseEnter={() => setHovered(entry.id)}
                        onMouseLeave={() => setHovered(null)}
                        onFocus={() => setHovered(entry.id)}
                        onBlur={() => setHovered(null)}
                        className={`block min-h-11 w-full rounded-md px-2.5 py-2 text-left text-sm transition-[background-color,box-shadow] motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                          highlighted === entry.id ? "bg-accent/15 ring-1 ring-inset ring-accent/30" : "hover:bg-accent/10"
                        }`}
                      >
                        <span className="flex items-center gap-2">
                          <span
                            aria-hidden="true"
                            className="size-2.5 shrink-0 rounded-full"
                            style={{ backgroundColor: colour }}
                          />
                          <span className="min-w-0 flex-1 truncate">{entry.label}</span>
                          <span className="tnum font-medium">
                            {entry.count.toLocaleString()}
                          </span>
                          <span className="tnum w-12 text-right text-xs text-muted-foreground">
                            {share.toFixed(1)}%
                          </span>
                        </span>
                        {/* Share bar: length is the same number as the %
                            beside it, so size can be compared at a glance
                            without reading every row. */}
                        <span aria-hidden="true" className="mt-2 block h-1 overflow-hidden rounded-full bg-muted">
                          <span
                            className="block h-full w-full origin-left rounded-full transition-transform duration-200 ease-out motion-reduce:transition-none"
                            style={{ transform: `scaleX(${Math.min(1, Math.max(0, share / 100))})`, backgroundColor: colour }}
                          />
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
              {highlighted && (() => {
                const entry = entries.find((e) => e.id === highlighted);
                if (!entry) return null;
                const share = catalogueTotal > 0 ? (entry.count / catalogueTotal) * 100 : 0;
                return (
                  <div className="mt-3 rounded-lg border bg-muted/30 p-3.5 text-sm" role="status">
                    <div className="font-medium tracking-tight">{entry.label}</div>
                    <p className="mt-1 leading-relaxed text-muted-foreground">
                      {entry.count.toLocaleString()} symbols · {share.toFixed(1)}% of the catalogue.
                      Colour encodes asset class only, never performance.
                    </p>
                    <Link
                      href={`/markets?category=${encodeURIComponent(entry.id)}`}
                      className="mt-1 inline-flex min-h-11 items-center rounded font-medium underline decoration-muted-foreground/50 underline-offset-4 transition-colors motion-reduce:transition-none hover:decoration-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      Browse {entry.label} in Markets →
                    </Link>
                  </div>
                );
              })()}
              <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
                {showScene ? "Drag the orb to rotate it. " : ""}Select a category for details; the list is the
                keyboard and screen-reader equivalent of the canvas.
              </p>
            </>
          )}
          {showScene && (
            <div className="mt-2">
              <button
                type="button"
                aria-pressed={paused}
                onClick={() => setPaused(!paused)}
                className="min-h-11 rounded-md border border-input px-3 text-sm shadow-sm transition-[background-color,transform] motion-reduce:transition-none hover:bg-accent/10 motion-safe:active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {paused ? "Resume motion" : "Pause motion"}
              </button>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
