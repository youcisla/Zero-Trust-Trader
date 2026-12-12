import { GET as ledgerSummary } from "../../ledger/route";

// Evidence summary alias: same public, account-free summary as
// GET /api/ledger (counts, ablation, Jev Brier, honest n-too-small).
export const dynamic = "force-dynamic";
export const maxDuration = 60;
export const GET = ledgerSummary;
