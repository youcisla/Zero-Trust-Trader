# Lane: oklch-skill (jakubkrehel)

Run by a real sub-agent in parallel with three other lanes. Read-only review of
the colour system in `dashboard/web/index.html`.

| Criterion | Score |
| --- | --- |
| Colour consistency | 50 |
| Perceptual uniformity | 35 |
| Accessibility / contrast | 50 |
| Semantic naming | 62 |
| Dark / light parity | 50 |
| **Mean** | **49** |

**Key findings**
- 64 colour literals outside the token blocks, plus a duplicated JS palette.
- No `oklch()` anywhere; the dark ground ramp steps are 0.032 / 0.022 / 0.026 /
  0.052 in OKLCH lightness - uneven elevation.
- Semantic trios drift past the visible threshold: `--neon` H 181.3 vs
  `--neon-line` 167.1; `--red` H 23.0 vs `--red-ink` 10.8.
- Light theme `--faint` 3.47:1 on bg; light `.log` inherits dark ink on a pinned
  dark panel (1.12:1).
- Light `--*-line` tokens collapse to 9-10% alpha washes while dark uses solid
  lines.

**Fix applied:** light `--faint` `#7b858f` -> `#616a74` (oklch L 0.612 ->
0.520, hue and chroma held). Measured: 3.47 -> 5.08 on bg, worst case 4.63 on
surface3. Guarded by the 43/43 node suite.
