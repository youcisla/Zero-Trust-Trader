// The ledger-wide gate also checks Jev coverage. Individual BUY cohorts
// can be much smaller, so apply the same floor to both groups here.
export const BUY_SAMPLE_FLOOR = 50;

type Summary = { n: number; mean_net_excess: number | null };

export function compareBuyCohorts(
  baseline: Summary | undefined,
  candidate: Summary | undefined,
  ledgerReady: boolean,
) {
  const missing = (group?: Summary) =>
    group ? Math.max(0, BUY_SAMPLE_FLOOR - group.n) : null;
  const controlGap = missing(baseline);
  const candidateGap = missing(candidate);
  const deltaPoints = ledgerReady && controlGap === 0 && candidateGap === 0
    && baseline?.mean_net_excess != null && candidate?.mean_net_excess != null
    ? 100 * (candidate.mean_net_excess - baseline.mean_net_excess)
    : null;
  return { controlGap, candidateGap, deltaPoints };
}
