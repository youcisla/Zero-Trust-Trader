# Lane: create-design-md (ibelick)

Run by a real sub-agent in parallel with three other lanes.

**Deliverable:** `dashboard/DESIGN.md`, regenerated from the real tokens in
`dashboard/web/index.html` (no invented values).

**Self-score: 64/100**

| Criterion | Weight | Score |
| --- | --- | --- |
| Tokens | 30% | 72 |
| Scales | 25% | 62 |
| Consistency | 30% | 55 |
| Documentation | 15% | 72 |

**Key findings**
- `--t0` and `--t1` are both 12px: eight named type steps, seven sizes.
- `.scrim` is declared twice with conflicting values (line 258 vs 535); the
  later rule wins, so the palette loses its blur and z-index.
- `--radius` and `--r` are both 10px, but compact density re-points only
  `--radius`.
- The JS chart palette (`C`, line 1300) re-types eight CSS tokens as hex, and
  chart series use pure green/red that match no token.
- Light `--faint` measured 3.47:1, below AA.

**Validation:** DESIGN.md lint 0 errors (1 deliberate `missing-primary`
warning), DTCG export succeeds (30 colours, 11 type scales, 2 radii,
12 spacing tokens).
