"use client";

import { useState } from "react";
import { SymbolSearch } from "./SymbolSearch";
import { Button } from "./ui/button";
import type { DiagnosticScan } from "@/lib/provider-check";

export function ProviderCheck() {
  const [ticker, setTicker] = useState("SPY");
  const [results, setResults] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);
  const [scan, setScan] = useState<DiagnosticScan | null>(null);
  const [error, setError] = useState("");
  async function check() {
    setPending(true);
    setResults({});
    setScan(null);
    setError("");
    try {
      const response = await fetch("/api/provider-check?ticker=" + encodeURIComponent(ticker), { method: "POST",
        headers: { "X-Provider-Check": "run" }, signal: AbortSignal.timeout(45000) });
      if (!response.ok) { setError((await response.json()).error || "Check unavailable"); return; }
      if (!response.body) throw Error();
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      const received = new Set<string>();
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        const lines = (buffer + chunk.value).split("\n");
        buffer = lines.pop()!;
        for (const line of lines) {
          const r = JSON.parse(line);
          if (r.name === ticker) {
            if (!r.scan) throw Error();
            setScan(r.scan);
            received.add(r.name);
            continue;
          }
          if (!received.has(ticker) || !["DeepSeek", "Jev"].includes(r.name)) throw Error();
          received.add(r.name);
          const detail = [r.state, r.model, r.ms + " ms", r.tokens == null ? null : r.tokens + " tokens", r.version].filter(Boolean).join(" · ");
          setResults(old => ({ ...old, [r.name]: detail }));
        }
      }
      if (!received.has("DeepSeek") || !received.has("Jev")) throw Error();
    } catch { setError("Check interrupted. A provider call may have been billed."); }
    finally { setPending(false); }
  }
  return <section aria-labelledby="provider-check" className="space-y-3 border-y py-4 text-sm">
    <h2 id="provider-check" className="text-lg font-semibold">Agent diagnostics</h2>
    <p>Owner only. DeepSeek and Jev Router receive the same price summary from Yahoo Finance.
      Jev selects a backend per request. No holdings, orders or recorded votes.</p>
    <p className="text-muted-foreground">Reserves two calls against this server’s daily limit only after verifying 21 completed daily bars.
      The last bar must be at most 96 hours old. Validation checks the response format and model identity, not forecast accuracy.</p>
    <fieldset disabled={pending} className="w-full max-w-xs">
      <label htmlFor="diagnostic-ticker" className="block pb-1">Instrument quoted in USD</label>
      <SymbolSearch id="diagnostic-ticker" value={ticker} onSelect={symbol => {
        setTicker(symbol);
        setError("");
        setScan(null);
        setResults({});
      }} />
    </fieldset>
    {scan && <div className="space-y-2 border-l-2 border-emerald-500 bg-muted/50 p-3">
      <h3 className="font-semibold">{ticker} · {scan.source} · {scan.bars} daily bars · {scan.currency}</h3>
      <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {[
          ["Last close", scan.close.toFixed(2)],
          [scan.change_intervals + "-interval price change", scan.price_change_20_bars_pct.toFixed(2) + "%"],
          ["Period low", scan.low.toFixed(2)],
          ["Period high", scan.high.toFixed(2)],
        ].map(([label, value]) => <div key={label}>
          <dt className="text-xs text-muted-foreground">{label}</dt>
          <dd className="font-mono text-base">{value}</dd>
        </div>)}
      </dl>
      <p className="text-xs leading-5 text-muted-foreground">
        Delayed, cached quotes · {scan.first.slice(0, 10)} to {scan.observed.slice(0, 10)} UTC.
        Last bar opened {scan.age_hours.toFixed(1)} hours before the check on {new Date(scan.checked).toLocaleString()}.
        Price change excludes dividends.
      </p>
    </div>}
    <div role="status">{["DeepSeek", "Jev"].map(name => <p key={name} className="flex flex-wrap justify-between gap-2 border-t py-2">
      <strong>{name}</strong><span>{results[name] ?? (pending ? "Checking…" : "Not checked")}</span>
    </p>)}{error && <p className="text-warn">{error}</p>}</div>
    <Button disabled={pending} onClick={check}>Check both providers</Button>
  </section>;
}
