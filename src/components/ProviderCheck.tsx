"use client";

import { useState } from "react";
import { Button } from "./ui/button";

export function ProviderCheck() {
  const [results, setResults] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  async function check() {
    setPending(true);
    setResults({});
    setError("");
    try {
      const response = await fetch("/api/provider-check", { method: "POST",
        headers: { "X-Provider-Check": "run" }, signal: AbortSignal.timeout(30000) });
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
    <p>Owner only. Reserves two calls against the daily limit on this server instance. DeepSeek and Jev Router receive the same synthetic case. Jev selects a backend for each request. No portfolio data, trades or recorded votes.</p>
    <div role="status">{["DeepSeek", "Jev"].map(name => <p key={name} className="flex flex-wrap justify-between gap-2 border-t py-2">
      <strong>{name}</strong><span>{results[name] ?? (pending ? "Checking…" : "Not checked")}</span>
    </p>)}{error && <p className="text-warn">{error}</p>}</div>
    <Button disabled={pending} onClick={check}>Check both providers</Button>
  </section>;
}
