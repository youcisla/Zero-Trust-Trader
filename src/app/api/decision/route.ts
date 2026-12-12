import { NextResponse } from "next/server";
import { fetchCloses, momentum, TICKERS } from "@/lib/yahoo";
import { findInstrument } from "@/lib/universe";
import { getFundamentals } from "@/lib/fundamentals";
import { newsFor } from "@/lib/news";
import { deepseekVerdict, jevVerdict, validProbability, type AiVerdict } from "@/lib/ai";
import { evaluateRisk, orchestrate } from "@/lib/agents";
import { state, logActivity } from "@/lib/state";
import { rateLimit, NO_STORE } from "@/lib/ratelimit";
import { validTicker } from "@/lib/utils";
import { RESEARCH_NOTE } from "@/lib/research";
import type { Gate } from "@/lib/types";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Six gates, ALL must pass for a BUY suggestion — otherwise NO_TRADE:
// scan (on-demand, any universe symbol), fundamentals (companies only,
// explicit N/A otherwise), news (0 headlines = fail), Risk veto
// (kill-switch / max position — a real gate, not just a trace line),
// DeepSeek jury, Jev probability. AI votes are only spent when the
// deterministic gates pass; otherwise they report not_run + reason.
// Fail closed everywhere. Demo/paper only; no order is placed here.
export async function GET(req: Request) {
  const rl = rateLimit(req, "decision", 20);
  if (!rl.ok) {
    return NextResponse.json(
      { error: "rate_limited", message: `Too many decision requests. Retry in ${rl.retryAfterSec}s.` },
      { status: 429, headers: { ...NO_STORE, "Retry-After": String(rl.retryAfterSec) } },
    );
  }
  const params = new URL(req.url).searchParams;
  const ticker = (params.get("ticker") ?? "").trim().toUpperCase();
  if (!validTicker(ticker)) {
    return NextResponse.json(
      { error: "bad_ticker", message: "Give a ticker like AI.PA, USO or PSX." },
      { status: 400, headers: NO_STORE },
    );
  }
  // Amount the Risk gate judges: default €50 (capped at the configured
  // max position so a lowered limit doesn't veto every default check);
  // an explicit amount_eur is enforced strictly against the max.
  const amountParam = params.get("amount_eur");
  const amountEur =
    amountParam == null ? Math.min(50, state.risk.maxPositionEur) : Number(amountParam);
  if (!Number.isFinite(amountEur) || amountEur <= 0) {
    return NextResponse.json(
      { error: "bad_amount", message: "amount_eur must be a positive number." },
      { status: 400, headers: NO_STORE },
    );
  }

  const instrument = findInstrument(ticker);
  // Unknown symbol not in the catalogue: treat as a company (fundamentals
  // required — fail closed), unless it's a known cross-asset ticker.
  const category = instrument?.category ?? (ticker in TICKERS ? "etfs" : "companies");

  // Independent legs in parallel; news/fundamentals fetched ONCE here
  // and passed into orchestrate (no duplicate fetch).
  const [scanLeg, fund, news] = await Promise.all([
    (async () => {
      if (instrument?.momentumExcluded) {
        return {
          pass: false,
          row: undefined as { momentumPct?: number; above200d?: boolean } | undefined,
          detail: `${ticker} is a ${instrument.kind ?? "macro indicator"} — excluded from momentum ranking; the scan gate cannot pass for a non-investable indicator`,
        };
      }
      const { closes, error } = await fetchCloses(ticker);
      if (error || !closes.length) {
        return {
          pass: false,
          row: undefined as { momentumPct?: number; above200d?: boolean } | undefined,
          detail: `scan error for ${ticker}: ${error ?? "no data"} — unknown = fail`,
        };
      }
      const m = momentum(closes);
      return {
        pass: m.mom > 0 && m.above200d,
        row: { momentumPct: Math.round(m.mom * 1000) / 10, above200d: m.above200d },
        detail: `12m ${(m.ret12m * 100).toFixed(1)}%, 1m ${(m.ret1m * 100).toFixed(1)}%, momentum ${(m.mom * 100).toFixed(1)}%, ${m.above200d ? "above" : "below"} 200-day average (${closes.length} bars, on-demand for any universe symbol)`,
      };
    })(),
    getFundamentals(ticker, category),
    newsFor(ticker, 5),
  ]);

  const gates: Gate[] = [
    { name: "Market scan (momentum + trend)", passed: scanLeg.pass, detail: scanLeg.detail },
  ];

  const fundApplicable = fund.applicable !== false;
  gates.push({
    name: "Fundamentals (ROE > 10%, margin > 10%, debt/equity < 1.5)",
    passed: fundApplicable ? fund.pass : true,
    detail: fundApplicable
      ? `${fund.status}: ROE ${fund.roePct ?? "?"}, margin ${fund.profitMarginPct ?? "?"}, debt/equity ${fund.debtEquity ?? "?"}${fund.period ? `, period ${fund.period}` : ""}${fund.reason ? ` — ${fund.reason}` : ""}`
      : `Not applicable — ${fund.reason ?? `${category} is not a company share.`}`,
  });

  const newsOk = news.total > 0 && news.sentimentScore >= 0;
  gates.push({
    name: "News sentiment (>= 0, at least 1 headline)",
    passed: newsOk,
    detail:
      news.total === 0
        ? "0 headlines found — no news evidence, gate fails (absence is not neutral)"
        : `sentiment ${news.sentimentScore} from ${news.total} headlines (keyword count — noisy, not a fact)`,
  });

  const riskOpts = {
    killSwitch: state.risk.killSwitch,
    killSwitchReason: state.risk.killSwitchReason,
    maxPositionEur: state.risk.maxPositionEur,
    dailyLossLimitPct: state.risk.dailyLossLimitPct,
  };
  const risk = evaluateRisk(amountEur, riskOpts);
  gates.push({
    name: "Risk veto (kill-switch + max position)",
    passed: !risk.vetoed,
    detail: risk.detail,
  });

  const { trace } = await orchestrate(
    ticker,
    { scan: scanLeg.row, amountEur, news, fundamentals: fund, category },
    riskOpts,
  );

  // AI votes: short-circuit the spend when deterministic gates fail.
  const deterministicPass = gates.every((g) => g.passed);
  const failedNames = gates.filter((g) => !g.passed).map((g) => g.name);
  let deepseek: AiVerdict;
  let jev: AiVerdict;
  if (!deterministicPass) {
    const reason = `deterministic gate(s) failed (${failedNames.join("; ")}) — AI vote not spent`;
    deepseek = { model: "deepseek-chat", verdict: "not_run", reason };
    jev = { model: "typesafe/jev-1.14", verdict: "not_run", reason };
  } else {
    const context = {
      ticker,
      category,
      amount_eur: amountEur,
      scan: scanLeg.row,
      scan_detail: scanLeg.detail,
      fundamentals: fund,
      news_sentiment: news.sentimentScore,
      news_total: news.total,
      news_headlines: news.items.map((i) => i.title),
      risk: { kill_switch: state.risk.killSwitch, max_position_eur: state.risk.maxPositionEur },
    };
    [deepseek, jev] = await Promise.all([deepseekVerdict(context), jevVerdict(context)]);
  }
  const dsBuy = deepseek.verdict === "BUY";
  const jvBuy = jev.verdict === "run" && validProbability(jev.p) && jev.p > 0.55;
  gates.push({
    name: "DeepSeek jury = BUY",
    passed: dsBuy,
    detail: String(deepseek.verdict ?? "not_run") + (deepseek.reason ? ` — ${deepseek.reason}` : ""),
  });
  gates.push({
    name: "Jev probability > 55%",
    passed: jvBuy,
    detail: validProbability(jev.p)
      ? `p=${jev.p}`
      : String(jev.verdict ?? "not_run") + (jev.reason ? ` — ${jev.reason}` : ""),
  });

  const reasons = gates.filter((g) => !g.passed).map((g) => `${g.name}: ${g.detail}`);
  const verdict = gates.every((g) => g.passed) ? "BUY" : "NO_TRADE";
  const plain =
    verdict === "BUY"
      ? "All six gates passed — consider a paper trade, still your call."
      : `Do not trade this on the current evidence. Failed: ${gates.filter((g) => !g.passed).map((g) => g.name).join("; ")}.`;
  const out = {
    ticker,
    category,
    amount_eur: amountEur,
    amountEur,
    decision: verdict,
    // Both casings, deliberately: snake_case API + camelCase UI contract.
    decision_plain: plain,
    decisionPlain: plain,
    sentiment_score: news.sentimentScore,
    sentimentScore: news.sentimentScore,
    news_total: news.total,
    gates,
    reasons,
    deepseek,
    jev,
    trace,
    ts: new Date().toISOString(),
    researchNote: RESEARCH_NOTE,
    note: "A BUY here is a suggestion for a paper trade, not a guarantee. No order is placed by this endpoint. Demo/paper only.",
  };
  logActivity("decision", `${ticker}: ${verdict}`, {
    gates_passed: gates.filter((g) => g.passed).length,
    total_gates: gates.length,
    amount_eur: amountEur,
    vetoed: risk.vetoed,
  });
  return NextResponse.json(out, { headers: NO_STORE });
}
