"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { api, type HistoryResponse } from "@/lib/client";
import { useUi, type Timeframe } from "@/lib/store";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "./ui/card";
import { Button } from "./ui/button";
import { fmtPct } from "@/lib/utils";

const FRAMES: { id: Timeframe; days: number | null; label: string }[] = [
  { id: "1D", days: 1, label: "1D" },
  { id: "1W", days: 7, label: "1W" },
  { id: "1M", days: 30, label: "1M" },
  { id: "1Y", days: 365, label: "1Y" },
  { id: "ALL", days: null, label: "ALL" },
];

export function HeroChart() {
  const ticker = useUi((s) => s.ticker);
  const timeframe = useUi((s) => s.timeframe);
  const setTimeframe = useUi((s) => s.setTimeframe);
  const { data, isLoading, error } = useQuery({
    queryKey: ["history", ticker],
    queryFn: () => api<HistoryResponse>(`/api/history?ticker=${encodeURIComponent(ticker)}`),
    refetchInterval: 60_000,
  });

  const points = useMemo(() => {
    if (!data) return [];
    const frame = FRAMES.find((f) => f.id === timeframe);
    const pts = frame?.days ? data.points.slice(-frame.days) : data.points;
    return pts.map((p) => ({ date: p.t, value: p.v }));
  }, [data, timeframe]);

  const change =
    points.length >= 2
      ? ((points[points.length - 1].value - points[0].value) / points[0].value) * 100
      : 0;

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <CardTitle>
              {ticker} · performance
              {data ? (
                <span className={`tnum ml-2 text-base ${change >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-red-600 dark:text-red-400"}`}>
                  {change >= 0 ? "↑" : "↓"} {fmtPct(change)} over this period
                </span>
              ) : null}
            </CardTitle>
            <CardDescription>
              {data ? `${data.n} days · as of ${data.as_of.slice(0, 10)} · Yahoo Finance chart API, no key.` : "Loading price history…"}
            </CardDescription>
          </div>
          <div className="flex rounded-md border" role="group" aria-label="Timeframe">
            {FRAMES.map((f) => (
              <Button
                key={f.id}
                size="sm"
                variant={timeframe === f.id ? "default" : "ghost"}
                onClick={() => setTimeframe(f.id)}
                className="rounded-none first:rounded-l-md last:rounded-r-md"
              >
                {f.label}
              </Button>
            ))}
          </div>
        </div>
      </CardHeader>
      <CardContent>
        {isLoading && <p className="text-sm text-muted-foreground">Loading chart…</p>}
        {error && <p className="text-sm text-destructive">Chart unavailable: {String(error)}</p>}
        {points.length > 1 && (
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={points} margin={{ top: 5, right: 5, left: 5, bottom: 5 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                <XAxis dataKey="date" tick={{ fontSize: 11 }} tickFormatter={(d: string) => d.slice(5)} minTickGap={40} />
                <YAxis domain={["auto", "auto"]} tick={{ fontSize: 11 }} width={60} />
                <Tooltip
                  formatter={(v) => [`$${Number(v).toFixed(2)}`, ticker]}
                  labelFormatter={(d) => `Date: ${d}`}
                />
                <Area type="monotone" dataKey="value" stroke="#2dd4a8" fill="#2dd4a8" fillOpacity={0.15} strokeWidth={2} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        )}
        <p className="mt-2 text-xs text-muted-foreground">
          Past performance is not a prediction. This chart shows what already happened.
        </p>
      </CardContent>
    </Card>
  );
}
