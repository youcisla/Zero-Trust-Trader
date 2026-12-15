"use client";

import { useId, useState } from "react";
import { searchUniverse } from "@/lib/universe";
import { normalizeSymbolInput } from "@/lib/chart-defaults";

export function SymbolSearch({ value, onSelect, id, label = "Symbol" }: {
  value: string; onSelect: (symbol: string) => void; id?: string; label?: string;
}) {
  const list = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const [index, setIndex] = useState(0);
  const matches = draft?.trim() ? searchUniverse(draft).slice(0, 6) : [];
  function commit(symbol = matches[index]?.symbol ?? normalizeSymbolInput(draft ?? "")) {
    setDraft(null);
    if (symbol && symbol !== value) onSelect(symbol);
  }
  return <div className="relative min-w-0">
    <input id={id} role="combobox" aria-label={label} aria-autocomplete="list" aria-expanded={!!matches.length}
      aria-controls={list} aria-activedescendant={matches.length ? list + index : undefined}
      autoComplete="off" spellCheck={false} value={draft ?? value}
      className="h-11 w-full min-w-0 rounded-md border border-input bg-background px-3 font-mono text-base focus-visible:ring-2 focus-visible:ring-ring sm:text-sm"
      onFocus={e => e.target.select()} onBlur={() => setDraft(null)}
      onChange={e => { setDraft(e.target.value); setIndex(0); }}
      onKeyDown={e => {
        if (e.nativeEvent.isComposing || draft === null) return;
        if (e.key === "Escape") setDraft(null);
        if (e.key === "Tab" && !e.shiftKey && matches.length) commit();
        if (e.key === "Enter") { e.preventDefault(); commit(); }
        if (matches.length && ["ArrowDown","ArrowUp"].includes(e.key)) {
          e.preventDefault();
          setIndex((index + (e.key === "ArrowDown" ? 1 : -1) + matches.length) % matches.length);
        }
      }} />
    <ul id={list} role="listbox" aria-label="Matching instruments" hidden={!matches.length}
      className="absolute left-0 z-50 mt-1 w-64 max-w-[75vw] rounded-md border bg-card p-1 shadow-xl">
      {matches.map(({symbol,name}, i) => <li key={symbol} id={list + i} role="option" aria-selected={index === i}
        className="flex min-h-11 cursor-pointer items-center gap-2 rounded px-2 text-sm hover:bg-muted aria-selected:bg-primary aria-selected:text-primary-foreground"
        onMouseDown={e => e.preventDefault()} onClick={() => commit(symbol)}>
        <strong>{symbol}</strong><span className="truncate">{name}</span>{index === i && <kbd className="ml-auto text-xs">Tab</kbd>}
      </li>)}
    </ul>
  </div>;
}
