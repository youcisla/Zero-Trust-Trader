"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, ReceiptText, TriangleAlert } from "lucide-react";
import { api } from "@/lib/client";
import type { PaperTrade } from "@/lib/types";
import { Card } from "./ui/card";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { SectionHeader } from "./ui/section-header";
import { StatusPill } from "./ui/status-pill";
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
  // A result is tagged with the ticker it belongs to: a request can
  // still be pending when the ticker changes underneath it, and its
  // result must never be read as covering the new ticket.
  const [result, setResult] = useState<{ ok: boolean; text: string; ticker: string } | null>(null);
  const resultRef = useRef<HTMLParagraphElement>(null);
  const focusedResultRef = useRef<typeof result>(null);
  useEffect(() => {
    // Recording clears the consent tick, which disables the focused
    // Record button; hand focus to the result instead of <body>.
    // Once per result, and only while it belongs to this ticker.
    if (result && result.ticker === ticker && focusedResultRef.current !== result) {
      focusedResultRef.current = result;
      resultRef.current?.focus();
    }
  }, [result, ticker]);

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
    queryFn: () => api<{ trades: PaperTrade[]; positions?: { ticker: string; openEur: number }[]; anonymous: boolean; canWrite: boolean; writeBlock: string | null;
      revision?: string; maxPositionEur?: number | null; storage: "memory" | "postgres" }>("/api/paper-trades"),
    refetchInterval: 30_000,
  });
  // Idempotency key is bound to the exact payload: a retry of the
  // same ticket reuses it (no double record), but editing ticker /
  // side / amount after a failure mints a fresh key instead of
  // replaying the old ticket as a "duplicate" (P2).
  const idemRef = useRef<{ key: string; fingerprint: string }>({ key: "", fingerprint: "" });
  const record = useMutation({
    // The ticket is snapshotted as mutation variables at click time,
    // so a ticker change while pending cannot rewrite what was sent
    // or what the result is attributed to.
    mutationFn: (ticket: { ticker: string; side: "buy" | "sell"; amountEur: number; confirm: boolean }) => {
      const fingerprint = `${ticket.ticker}|${ticket.side}|${ticket.amountEur}`;
      if (!idemRef.current.key || idemRef.current.fingerprint !== fingerprint)
        idemRef.current = {
          key: crypto.randomUUID(),
          fingerprint,
        };
      return api<{ message: string }>("/api/paper-trades", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": idemRef.current.key },
        body: JSON.stringify({ ticker: ticket.ticker, side: ticket.side, amount_eur: ticket.amountEur, confirm_understand: ticket.confirm }),
      });
    },
    onSuccess: (d, ticket) => {
      idemRef.current = { key: "", fingerprint: "" };
      setResult({ ok: true, text: d.message, ticker: ticket.ticker });
      setConfirm(false);
      qc.invalidateQueries({ queryKey: ["paper-trades"] });
      qc.invalidateQueries({ queryKey: ["activity"] });
    },
    onError: (e, ticket) => {
      qc.invalidateQueries({ queryKey: ["paper-trades"] });
      setResult({
        ok: false,
        ticker: ticket.ticker,
        text: `Could not record: ${friendlyError(e, "the paper trade could not be recorded. The kill-switch may be on, or you may need to sign in first.")}`,
      });
    },
  });

  const held = data?.positions?.find((p) => p.ticker === ticker)?.openEur ?? 0;
  const selling = side === "sell";
  // Guests see no positions, so the server is the only judge of their sells.
  const ticketLimit = selling && !data?.anonymous ? held : Math.min(MAX_EUR, data?.maxPositionEur ?? MAX_EUR);
  const amt = Number(amount);
  const amountError =
    selling && data && !data.anonymous && held === 0
      ? `You have no open ${ticker} practice position to close.`
      : amount.trim() === "" || !Number.isFinite(amt)
      ? "Enter an amount in euros."
      : amt < (selling ? 0.01 : 1)
        ? `The amount has to be at least €${selling ? "0.01" : "1"}.`
        : Math.abs(amt * 100 - Math.round(amt * 100)) > 1e-9
          ? "Use whole cents, like €10.50."
          : amt > ticketLimit
            ? selling && !data?.anonymous
              ? `You hold €${held.toFixed(2)} of ${ticker} at entry value. Lower the amount to close part of it.`
              : `This ticket is capped at €${ticketLimit}. Lower the amount to record it.`
            : null;
  const writable = data?.canWrite === true && !error;
  const [revision, setRevision] = useState(data?.revision);
  if (revision !== data?.revision || (!writable && confirm)) {
    setRevision(data?.revision);
    setConfirm(false);
  }
  const canRecord = writable && !amountError && confirm && !record.isPending;
  const editTicket = () => {
    setConfirm(false);
    setResult(null);
  };

  return (
    <Card id="trade" className="space-y-4 p-panel">
      <div className="flex items-start gap-2">
        <ReceiptText className="mt-1 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <SectionHeader
          className="mb-0 min-w-0 flex-1"
          title="Paper trade ticket"
          description="Practice only. No real money moves and nothing is sent to a broker. Total paper purchases are also limited."
          action={<StatusPill tone="warn">Paper trading · no real orders</StatusPill>}
        />
      </div>
      <div className="space-y-4">
        {!writable && !isLoading && (
          <div className="border-y py-3 text-sm leading-6" role="status">
            <p>{!error && data?.writeBlock ? data.writeBlock : "Journal access could not be verified. Recording is disabled."}</p>
            <div className="flex flex-wrap gap-x-4">
              <Link className="inline-flex min-h-11 items-center underline underline-offset-4"
                href={"/practice?ticker=" + encodeURIComponent(ticker)}>Open local replay for {ticker}</Link>
              <button type="button" className="min-h-11 underline underline-offset-4" onClick={() => refetch()}>Check access again</button>
            </div>
            <p className="text-muted-foreground">Local replay uses historical prices and writes nothing to the journal.</p>
          </div>
        )}
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1">
            <span id="paper-side-label" className="block text-xs font-medium text-muted-foreground">
              Paper trade side
            </span>
            <div className="flex items-center gap-1 rounded-lg border bg-muted/60 p-1" role="group" aria-labelledby="paper-side-label">
              {(["buy", "sell"] as const).map((s) => (
                <Button
                  key={s}
                  disabled={record.isPending}
                  aria-pressed={side === s}
                  variant={side === s ? "default" : "ghost"}
                  size="sm"
                  className={`min-h-11 min-w-20 rounded-md px-4 text-sm focus-visible:relative focus-visible:z-10 ${
                    side === s ? "font-semibold shadow-sm" : "font-medium text-muted-foreground hover:text-foreground"
                  }`}
                  onClick={() => {
                    setSide(s);
                    if (s === "sell" && held > 0) setAmount(held.toFixed(2));
                    editTicket();
                  }}
                >
                  <span
                    aria-hidden="true"
                    className={`size-1.5 shrink-0 rounded-full transition-colors duration-150 motion-reduce:transition-none ${side === s ? "bg-primary-foreground" : "bg-muted-foreground/50"}`}
                  />
                  {s === "buy" ? "Buy" : "Sell"}
                </Button>
              ))}
            </div>
          </div>
          <div className="space-y-1">
            <label htmlFor="paper-amount" className="block text-xs font-medium text-muted-foreground">
              {selling && !data?.anonymous ? `Entry value to close (EUR, you hold €${held.toFixed(2)})` : `Amount (EUR, max €${ticketLimit})`}
            </label>
            <input
              id="paper-amount"
              type="number"
              inputMode="decimal"
              min={selling ? 0.01 : 1}
              max={ticketLimit}
              step="0.01"
              value={amount}
              disabled={record.isPending}
              aria-invalid={amountError ? true : undefined}
              aria-describedby={amountError ? "paper-amount-error" : undefined}
              onChange={(e) => { setAmount(e.target.value); editTicket(); }}
              className="h-11 w-28 max-w-full rounded-md border border-input bg-transparent px-3 text-base tnum focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:text-sm"
            />
          </div>
          <span className="pb-2.5 text-sm text-muted-foreground">
            of <span className="font-medium text-foreground">{ticker}</span>
          </span>
        </div>
        {amountError && (
          <p id="paper-amount-error" className="flex items-start gap-1.5 text-sm font-medium leading-6 text-warn" role="alert">
            <TriangleAlert className="mt-1 size-4 shrink-0" aria-hidden="true" />
            {amountError}
          </p>
        )}

        {/* The ticket read back in plain words before anything is recorded. */}
        <dl className="grid grid-cols-2 gap-x-4 gap-y-3 rounded-lg border p-4 text-sm sm:grid-cols-4">
          <div>
            <dt className="text-xs font-medium text-muted-foreground">You would</dt>
            <dd className="mt-0.5 font-medium leading-6 capitalize">{side} {ticker}</dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-muted-foreground">Paper amount</dt>
            <dd className="mt-0.5 font-medium leading-6 tnum">{amountError ? "—" : `€${amt.toFixed(2)}`}</dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-muted-foreground">{selling ? "Left open" : "If it fell 10%"}</dt>
            <dd className="mt-0.5 font-medium leading-6 tnum">{selling ? (amountError || data?.anonymous ? "—" : `€${(held - amt).toFixed(2)}`) : amountError ? "—" : `−€${(amt * 0.1).toFixed(2)} on paper`}</dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-muted-foreground">Estimated cost</dt>
            <dd className="mt-0.5 font-medium leading-6">Shown after recording</dd>
          </div>
        </dl>
        <p className="max-w-prose text-data leading-5 text-muted-foreground">
          Costs are estimated with an unverified fee schedule and an assumed spread. If the
          currency or category cannot be priced, it reads “cost unknown”.
          {side === "sell" ? " A paper sell closes your oldest open buys of this symbol first, at the last market price." : ""}
        </p>

        <label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-sm leading-6">
          <input
            type="checkbox"
            checked={confirm}
            disabled={!writable || record.isPending}
            onChange={(e) => setConfirm(e.target.checked)}
            className="size-5 shrink-0 rounded accent-[var(--up)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
          />
          I understand I can lose money.
        </label>
        <div className="flex flex-wrap items-center gap-3">
          <Button
            className="min-h-11"
            disabled={!canRecord}
            onClick={() => record.mutate({ ticker, side, amountEur: amt, confirm })}
          >
            {record.isPending ? (
              <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
            ) : null}
            {record.isPending
              ? "Recording…"
              : `Record paper ${side}${amountError ? "" : ` — €${amt.toFixed(2)}`}`}
          </Button>
          {!canRecord && writable && !record.isPending && (
            <span className="text-data leading-5 text-muted-foreground">
              {amountError ? "Fix the amount above to continue." : "Tick the box above to continue."}
            </span>
          )}
        </div>
        {result && result.ticker === ticker && (
          <p
            ref={resultRef}
            tabIndex={-1}
            className={`rounded-lg border p-4 text-sm leading-6 focus:outline-none focus:ring-2 focus:ring-ring ${result.ok ? "border-up/40 bg-up/5" : "border-warn/40 bg-warn/5"}`}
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
          <EmptyState title={data?.anonymous ? "Sign in to view session history" : "No paper trades yet"}>
            {data?.storage === "postgres" ? "PostgreSQL practice history is restricted to the configured operator." : "History shows only practice records from this signed-in session. Guest records stay hidden."}
            Paper trades are practice records in this app only. They are not eToro trades, and a
            run of paper wins is not proof that a strategy works.
          </EmptyState>
        )}
        {data && data.trades.length > 0 && (
          <div className="space-y-2 text-sm">
            <h3 className="text-sm font-semibold">
              Recorded paper trades{" "}
              <span className="font-normal text-muted-foreground">
                (latest {Math.min(5, data.trades.length)} of {data.trades.length})
              </span>
            </h3>
            <div className="overflow-x-auto rounded-lg border">
              <table className="data-table">
                <caption className="sr-only">Latest recorded paper trades with side, ticker, time, amount, estimated cost and result.</caption>
                <thead>
                  <tr>
                    <th scope="col">Side</th>
                    <th scope="col">Symbol</th>
                    <th scope="col">Time</th>
                    <th scope="col" className="num">Amount</th>
                    <th scope="col" className="num">Est. cost</th>
                    <th scope="col" className="num">Result</th>
                  </tr>
                </thead>
                <tbody>
                  {data.trades.slice(-5).reverse().map((t) => (
                    <tr key={t.id}>
                      <td>
                        <Badge variant={t.side === "buy" ? "up" : "secondary"}>{t.side.toUpperCase()}</Badge>
                      </td>
                      <td className="font-mono font-medium">{t.ticker}</td>
                      <td className="whitespace-nowrap text-data text-muted-foreground">
                        <time dateTime={t.ts} className="tnum">
                          {new Date(t.ts).toLocaleString()}
                        </time>
                      </td>
                      <td className="num whitespace-nowrap">€{t.amountEur.toFixed(2)}</td>
                      <td className="num whitespace-nowrap text-muted-foreground">
                        {t.estimatedRoundTripCostEur === null
                          ? "unknown"
                          : `€${t.estimatedRoundTripCostEur.toFixed(2)}`}
                      </td>
                      <td className="num whitespace-nowrap">
                        {t.closes === undefined ? "—" : t.realizedEur == null ? "unknown"
                          : `${t.realizedEur < 0 ? "−" : "+"}€${Math.abs(t.realizedEur).toFixed(2)}`}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </Card>
  );
}
