"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, ReceiptText } from "lucide-react";
import { api } from "@/lib/client";
import type { PaperTrade } from "@/lib/types";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "./ui/card";
import { Button } from "./ui/button";
import { useUi } from "@/lib/store";
import { friendlyError } from "./format";

export function PaperTicket() {
  const qc = useQueryClient();
  const ticker = useUi((s) => s.ticker);
  const [amount, setAmount] = useState("50");
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [confirm, setConfirm] = useState(false);
  const [result, setResult] = useState<string | null>(null);

  const { data } = useQuery({
    queryKey: ["paper-trades"],
    queryFn: () => api<{ trades: PaperTrade[] }>("/api/paper-trades"),
    refetchInterval: 30_000,
  });
  const record = useMutation({
    mutationFn: () =>
      api<{ message: string }>("/api/paper-trades", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ticker, side, amount_eur: Number(amount), confirm_understand: confirm }),
      }),
    onSuccess: (d) => {
      setResult(d.message);
      setConfirm(false);
      qc.invalidateQueries({ queryKey: ["paper-trades"] });
      qc.invalidateQueries({ queryKey: ["activity"] });
    },
    onError: (e) => setResult(`Could not record: ${friendlyError(e, "the paper trade could not be recorded. The kill-switch may be on, or you may need to sign in first.")}`),
  });

  const amt = Number(amount) || 0;
  const estCost = Math.round(amt * 0.01 * 100) / 100;

  return (
    <Card id="trade">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <ReceiptText className="size-5" /> Paper trade ticket
        </CardTitle>
        <CardDescription>
          Practice only. No real money moves, no order is sent to any broker.
          Max paper size €50 per trade.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap gap-2">
          <div className="flex gap-2" role="group" aria-label="Paper trade side">
            <Button aria-pressed={side === "buy"} variant={side === "buy" ? "default" : "outline"} size="sm" onClick={() => setSide("buy")}>Buy</Button>
            <Button aria-pressed={side === "sell"} variant={side === "sell" ? "default" : "outline"} size="sm" onClick={() => setSide("sell")}>Sell</Button>
          </div>
          <label className="sr-only" htmlFor="paper-amount">Amount in euros</label>
          <input
            id="paper-amount"
            type="number"
            min={1}
            max={50}
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            className="h-9 w-28 rounded-md border border-input bg-transparent px-3 text-base tnum sm:text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
          <span className="self-center text-sm text-muted-foreground">EUR — {ticker}</span>
        </div>
        <p className="rounded-lg border p-3 text-sm">
          Plainly: you would {side} <strong>{ticker}</strong> for <strong className="tnum">€{amt.toFixed(2)}</strong>.
          Estimated round-trip cost <strong className="tnum">€{estCost.toFixed(2)}</strong> (about 1%).
          If it fell 10%, you would lose about <strong className="tnum">€{(amt * 0.1).toFixed(2)}</strong> on paper.
        </p>
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            checked={confirm}
            onChange={(e) => setConfirm(e.target.checked)}
            className="mt-0.5 size-4 accent-[var(--up)]"
          />
          I understand I can lose money.
        </label>
        <Button disabled={!confirm || record.isPending || amt <= 0} onClick={() => record.mutate()}>
          {record.isPending ? <Loader2 className="animate-spin" /> : null}
          Record paper trade
        </Button>
        {result && <p className="text-sm text-muted-foreground">{result}</p>}
        {data && data.trades.length > 0 && (
          <div className="space-y-1 text-sm">
            <div className="font-medium">Recorded paper trades ({data.trades.length})</div>
            {data.trades.slice(-5).reverse().map((t) => (
              <div key={t.id} className="flex justify-between gap-2">
                <span>{t.side.toUpperCase()} {t.ticker}</span>
                <span className="tnum">€{t.amountEur.toFixed(2)} · est. cost €{t.estimatedRoundTripCostEur.toFixed(2)}</span>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
