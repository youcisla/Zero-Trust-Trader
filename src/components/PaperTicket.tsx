"use client";

import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, ReceiptText } from "lucide-react";
import { api } from "@/lib/client";
import type { PaperTrade } from "@/lib/types";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "./ui/card";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { useUi } from "@/lib/store";
import { friendlyError } from "./format";
import { Skeleton } from "./ui/skeleton";
import { EmptyState, ErrorBanner } from "./ui/states";

const MAX_EUR = 50;

export function PaperTicket({ symbol }: { symbol?: string } = {}) {
  const qc = useQueryClient();
  const storeTicker = useUi((s) => s.ticker);
  const ticker = symbol ?? storeTicker;
  const [amount, setAmount] = useState("50");
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [confirm, setConfirm] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  // Consent and the last result belong to one exact ticket. Changing the
  // ticker under the form clears both, so neither is read as covering a
  // different trade. Side and amount edits do the same in their handlers.
  const [prevTicker, setPrevTicker] = useState(ticker);
  if (prevTicker !== ticker) {
    setPrevTicker(ticker);
    setConfirm(false);
    setResult(null);
  }

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["paper-trades"],
    queryFn: () => api<{ trades: PaperTrade[] }>("/api/paper-trades"),
    refetchInterval: 30_000,
  });
  // Idempotency key is bound to the exact payload: a retry of the
  // same ticket reuses it (no double record), but editing ticker /
  // side / amount after a failure mints a fresh key instead of
  // replaying the old ticket as a "duplicate" (P2).
  const idemRef = useRef<{ key: string; fingerprint: string }>({ key: "", fingerprint: "" });
  const record = useMutation({
    mutationFn: () => {
      const fingerprint = `${ticker}|${side}|${Number(amount)}`;
      if (!idemRef.current.key || idemRef.current.fingerprint !== fingerprint)
        idemRef.current = {
          key: `paper-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`,
          fingerprint,
        };
      return api<{ message: string }>("/api/paper-trades", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": idemRef.current.key },
        body: JSON.stringify({ ticker, side, amount_eur: Number(amount), confirm_understand: confirm }),
      });
    },
    onSuccess: (d) => {
      idemRef.current = { key: "", fingerprint: "" };
      setResult({ ok: true, text: d.message });
      setConfirm(false);
      qc.invalidateQueries({ queryKey: ["paper-trades"] });
      qc.invalidateQueries({ queryKey: ["activity"] });
    },
    onError: (e) =>
      setResult({
        ok: false,
        text: `Could not record: ${friendlyError(e, "the paper trade could not be recorded. The kill-switch may be on, or you may need to sign in first.")}`,
      }),
  });

  const amt = Number(amount);
  const amountError =
    amount.trim() === "" || !Number.isFinite(amt)
      ? "Enter an amount in euros."
      : amt < 1
        ? "The amount has to be at least €1."
        : Math.abs(amt * 100 - Math.round(amt * 100)) > 1e-9
          ? "Use whole cents, like €10.50."
          : amt > MAX_EUR
            ? `Paper trades are capped at €${MAX_EUR} each. Lower the amount to record this one.`
            : null;
  const canRecord = !amountError && confirm && !record.isPending;
  const editTicket = () => {
    setConfirm(false);
    setResult(null);
  };

  return (
    <Card id="trade">
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">
          <ReceiptText className="size-5" aria-hidden="true" /> Paper trade ticket
          <Badge variant="outline">Paper trading · no real orders</Badge>
        </CardTitle>
        <CardDescription>
          Practice only. No real money moves and nothing is sent to a broker. Each paper
          trade is capped at €{MAX_EUR}; recording without signing in is capped in total too.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1">
            <span id="paper-side-label" className="block text-xs font-medium text-muted-foreground">
              Paper trade side
            </span>
            <div className="flex gap-2" role="group" aria-labelledby="paper-side-label">
              <Button
                disabled={record.isPending}
                aria-pressed={side === "buy"}
                variant={side === "buy" ? "default" : "outline"}
                size="sm"
                className="min-h-11 min-w-16"
                onClick={() => { setSide("buy"); editTicket(); }}
              >
                Buy
              </Button>
              <Button
                disabled={record.isPending}
                aria-pressed={side === "sell"}
                variant={side === "sell" ? "default" : "outline"}
                size="sm"
                className="min-h-11 min-w-16"
                onClick={() => { setSide("sell"); editTicket(); }}
              >
                Sell
              </Button>
            </div>
          </div>
          <div className="space-y-1">
            <label htmlFor="paper-amount" className="block text-xs font-medium text-muted-foreground">
              Amount (EUR, max €{MAX_EUR})
            </label>
            <input
              id="paper-amount"
              type="number"
              inputMode="decimal"
              min={1}
              max={MAX_EUR}
              step="0.01"
              value={amount}
              disabled={record.isPending}
              aria-invalid={amountError ? true : undefined}
              aria-describedby={amountError ? "paper-amount-error" : undefined}
              onChange={(e) => { setAmount(e.target.value); editTicket(); }}
              className="h-11 w-28 rounded-md border border-input bg-transparent px-3 text-base tnum focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:text-sm"
            />
          </div>
          <span className="pb-2.5 text-sm text-muted-foreground">
            of <span className="font-medium text-foreground">{ticker}</span>
          </span>
        </div>
        {amountError && (
          <p id="paper-amount-error" className="text-sm text-warn" role="alert">
            {amountError}
          </p>
        )}

        {/* The ticket read back in plain words before anything is recorded. */}
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-lg border p-3 text-sm sm:grid-cols-4">
          <div>
            <dt className="text-xs text-muted-foreground">You would</dt>
            <dd className="font-medium capitalize">{side} {ticker}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Paper amount</dt>
            <dd className="font-medium tnum">{amountError ? "—" : `€${amt.toFixed(2)}`}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">If it fell 10%</dt>
            <dd className="font-medium tnum">{amountError ? "—" : `−€${(amt * 0.1).toFixed(2)} on paper`}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Estimated cost</dt>
            <dd className="font-medium">Shown after recording</dd>
          </div>
        </dl>
        <p className="text-xs text-muted-foreground">
          The cost estimate comes from a labelled cost model (an unverified fee schedule plus an
          assumed spread), or reads “cost unknown” when the currency or category cannot be priced.
          {side === "sell" ? " A paper sell is only a record. It does not close a tracked position." : ""}
        </p>

        <label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-sm">
          <input
            type="checkbox"
            checked={confirm}
            disabled={record.isPending}
            onChange={(e) => setConfirm(e.target.checked)}
            className="size-5 shrink-0 accent-[var(--up)]"
          />
          I understand I can lose money.
        </label>
        <div className="flex flex-wrap items-center gap-3">
          <Button className="min-h-11" disabled={!canRecord} onClick={() => record.mutate()}>
            {record.isPending ? (
              <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
            ) : null}
            {record.isPending
              ? "Recording…"
              : `Record paper ${side}${amountError ? "" : ` — €${amt.toFixed(2)}`}`}
          </Button>
          {!canRecord && !record.isPending && (
            <span className="text-xs text-muted-foreground">
              {amountError ? "Fix the amount above to continue." : "Tick the box above to continue."}
            </span>
          )}
        </div>
        {result && (
          <p
            className={`rounded-lg border p-3 text-sm ${result.ok ? "border-up/40" : "border-warn/40 text-warn"}`}
            role={result.ok ? "status" : "alert"}
          >
            {result.text}
          </p>
        )}

        {isLoading && (
          <div aria-busy="true" className="space-y-2">
            <span className="sr-only">Loading recorded paper trades…</span>
            <Skeleton className="h-4 w-56" />
            <Skeleton className="h-4 w-40" />
          </div>
        )}
        {error && (
          <ErrorBanner
            message={`Recorded paper trades unavailable: ${friendlyError(error, "the paper trade list could not be loaded. It retries automatically.")}`}
            onRetry={() => refetch()}
          />
        )}
        {data && data.trades.length === 0 && (
          <EmptyState title="No paper trades yet">
            Record one above and it will appear here and in the activity log on the Risk page.
            Paper trades are practice records in this app only. They are not eToro trades, and a
            run of paper wins is not proof that a strategy works.
          </EmptyState>
        )}
        {data && data.trades.length > 0 && (
          <div className="space-y-1 text-sm">
            <div className="font-medium">
              Recorded paper trades{" "}
              <span className="font-normal text-muted-foreground">
                (latest {Math.min(5, data.trades.length)} of {data.trades.length})
              </span>
            </div>
            <ul className="divide-y rounded-lg border">
              {data.trades.slice(-5).reverse().map((t) => (
                <li key={t.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 p-3">
                  <span className="flex items-center gap-2">
                    <Badge variant={t.side === "buy" ? "up" : "secondary"}>{t.side.toUpperCase()}</Badge>
                    <span className="font-medium">{t.ticker}</span>
                    <time dateTime={t.ts} className="text-xs text-muted-foreground">
                      {new Date(t.ts).toLocaleString()}
                    </time>
                  </span>
                  <span className="tnum">
                    €{t.amountEur.toFixed(2)}
                    <span className="text-muted-foreground">
                      {" "}· est. cost{" "}
                      {t.estimatedRoundTripCostEur === null
                        ? "unknown"
                        : `€${t.estimatedRoundTripCostEur.toFixed(2)}`}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
