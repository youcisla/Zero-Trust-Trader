// Research findings the whole app is built around (docs/research.md).
// These are not marketing copy: they are the reason the edge lives in
// deterministic rules + the Risk veto, with LLMs as votes only.

export const RESEARCH = {
  wang: "Wang et al. arXiv 2611.19530 (14 Nov 2026): 0 of 91 LLM trading-agent runs had significant 4-factor alpha; median 78% of return was market/style exposure. LLMs earn beta, not alpha — the edge must come from deterministic rules + the Risk veto, with DeepSeek/Jev as votes only.",
  momentumCrash:
    "Momentum crashes: Mar–Apr 2009 −42%/−46%; 1932 −61%/−74%. Losers rose +163% while winners rose +8% in Mar–May 2009.",
  factorDecay:
    "Factor decay (McLean–Pontiff): returns 58% lower after publication; new factors should clear t > 3.0 (Harvey–Liu–Zhu).",
  peadTrap:
    "PEAD look-ahead trap: +32 bp/trade by calendar date, −6.7 bp replayed by publication minute.",
  newsIrDecay:
    "News sentiment long–short IR fell 0.76 (2003–07) to 0.25 (2008–17), −66%.",
  pairsRebuild:
    "Pairs: a CQF rebuild found nothing worth trading in three universes (S&P 500 stocks, ETFs, commodity futures).",
  memeEvidence:
    "Meme sniping: VaultX (2026-11-19) — buying new Solana coins at launch lost in almost every setting; copy-trading the best wallet lost 17%/trade even 0.5s late. 16 paper bots, 2,639 trades, 0 profitable. 76,000 of 100,000 Solana tokens in H1 2025 were rugs.",
} as const;

export const RESEARCH_NOTE =
  "Wang et al. arXiv 2611.19530: 0 of 91 LLM trading-agent runs had significant 4-factor alpha. This verdict is a deterministic gate check plus LLM votes — not an edge by itself.";
