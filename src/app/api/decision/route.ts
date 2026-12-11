import { NextResponse } from "next/server";
import { fetchCloses, momentum, TICKERS } from "@/lib/yahoo";
import { getFundamentals } from "@/lib/fundamentals";
import { newsFor } from "@/lib/news";
import { deepseekVerdict, jevVerdict } from "@/lib/ai";
import { orchestrate } from "@/lib/agents";
import { state, logActivity } from "@/lib/state";
import { validTicker } from "@/lib/utils";
import { RESEARCH_NOTE } from "@/lib/research";
import type { Gate } from "@/lib/types";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Five gates, all must pass for a BUY suggestion — otherwise NO_TRADE.
// Fail closed: missing keys or a failed gate = NO_TRADE, never a guess.
export async function GET(req: Request) {
  const ticker = (new URL(req.url).searchParams.get("ticker") ?? "").trim().toUpperCase();
  if (!validTicker(ticker)) {
    return NextResponse.json({ error: "bad_ticker", message: "Give a ticker like AI.PA, USO or PSX." }, { status: 400 });
  }

  // 1. Scan / momentum gate
  let scanPass = false;
  let scanDetail = "no scan data";
  let scanRow: { momentumPct?: number; above200d?: boolean } | undefined;
  if (ticker in TICKERS) {
    const { closes, error } = await fetchCloses(ticker);
    if (!error && closes.length) {
      const m = momentum(closes);
      scanRow = { momentumPct: Math.round(m.mom * 1000) / 10, above200d: m.above200d };
      scanPass = m.mom > 0 && m.above200d;
      scanDetail = `12m ${(m.ret12m * 100).toFixed(1)}%, 1m ${(m.ret1m * 100).toFixed(1)}%, momentum ${(m.mom * 100).toFixed(1)}%, ${m.above200d ? "above" : "below"} 200-day average`;
    } else {
      scanDetail = `scan error: ${error ?? "no data"}`;
    }
  } else {
    scanDetail = "ticker is not in the cross-asset scan universe — scan gate cannot pass";
  }
  const gates: Gate[] = [{ name: "Market scan (momentum + trend)", passed: scanPass, detail: scanDetail }];

  // 2–3. Fundamentals + news (unknown = fail, never a pass)
  const fund = await getFundamentals(ticker);
  const fundPass = fund.pass;
  gates.push({
    name: "Fundamentals (ROE > 10%, margin > 10%, debt/equity < 1.5)",
    passed: fundPass,
    detail: `${fund.status}: ROE ${fund.roePct ?? "?"}, margin ${fund.profitMarginPct ?? "?"}, debt/equity ${fund.debtEquity ?? "?"} — ${fund.reason ?? ""}`.trim(),
  });
  const news = await newsFor(ticker, 5);
  const newsOk = news.sentimentScore >= 0;
  gates.push({
    name: "News sentiment (>= 0)",
    passed: newsOk,
    detail: `sentiment ${news.sentimentScore} from ${news.items.length} headlines (keyword count — noisy, not a fact)`,
  });

  // Agent trace (news, fundamentals, scout, skeptic, chief, risk, jury)
  const { trace } = await orchestrate(ticker, { scan: scanRow }, {
    killSwitch: state.risk.killSwitch,
    maxPositionEur: state.risk.maxPositionEur,
    dailyLossLimitPct: state.risk.dailyLossLimitPct,
  });

  // 4–5. AI votes — only run when keys exist; otherwise not_run (fail closed)
  const context = {
    ticker,
    scan: scanRow,
    scan_detail: scanDetail,
    fundamentals: fund,
    news_sentiment: news.sentimentScore,
    news_headlines: news.items.map((i) => i.title),
  };
  const deepseek = await deepseekVerdict(context);
  const jev = await jevVerdict(context);
  const dsBuy = deepseek.verdict === "BUY";
  const jvBuy = jev.verdict === "run" && typeof jev.p === "number" && (jev.p as number) > 0.55;
  gates.push({
    name: "DeepSeek jury (Free) = BUY",
    passed: dsBuy,
    detail: String(deepseek.verdict ?? "not_run") + (deepseek.reason ? ` — ${deepseek.reason}` : ""),
  });
  gates.push({
    name: "Jev probability (Premium) > 55%",
    passed: jvBuy,
    detail: typeof jev.p === "number" ? `p=${jev.p}` : String(jev.verdict ?? "not_run") + (jev.reason ? ` — ${jev.reason}` : ""),
  });

  const reasons = gates.filter((g) => !g.passed).map((g) => `${g.name}: ${g.detail}`);
  const verdict = gates.every((g) => g.passed) ? "BUY" : "NO_TRADE";
  const out = {
    ticker,
    decision: verdict,
    decision_plain:
      verdict === "BUY"
        ? "All five gates passed — consider a paper trade, still your call."
        : "Do not trade this on the current evidence.",
    gates,
    reasons,
    deepseek,
    jev,
    trace,
    ts: new Date().toISOString(),
    researchNote: RESEARCH_NOTE,
    note: "A BUY here is a suggestion for a paper trade, not a guarantee. No order is placed by this endpoint.",
  };
  logActivity("decision", `${ticker}: ${verdict}`, {
    gates_passed: gates.filter((g) => g.passed).length,
    total_gates: gates.length,
  });
  return NextResponse.json(out);
}
