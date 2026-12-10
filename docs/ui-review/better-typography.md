# UI review - better-typography (npx ui-skills get better-typography)

## Score: 8/10

| Measured rule | Verdict | Evidence |
| --- | --- | --- |
| Weight 400+ below 18px | pass | no light weights in the UI |
| 60-75 character measure | pass | prose capped at 65ch this session |
| Unitless line-height | unverified | not checked across roles |
| 16px inputs on iOS | unverified | the search input size was not checked |
| `tabular-nums` on changing values | **fixed this session** | added to tables; the mono face covers the rest |
| `text-wrap: balance` on headings only, never paragraphs | pass | applied to h1-h3 only; prose uses `pretty` |
| Letter-spacing: uppercase labels <=14px take 0.05em | **fixed this session** | `th,.badge{letter-spacing:.05em}` |
| Heading sizes descend with level | unverified | h2/h3 exist; full hierarchy not mapped |
| Truncation with a way back | pass | card values are truncated with the full text in `title` |

## Fixes

1. Set unitless line-heights per role (display 1.1, headings 1.2-1.3, body 1.5-1.6).
2. Ensure form inputs are 16px on touch (iOS zoom).
3. Map the heading levels once and keep them descending.

## Reusable judgment

This lane is the best-scoring of the seven design lanes: the console's numeric honesty (mono, tabular, explicit nulls) is exactly what the skill asks for, and the two fixes it prompted (measure, tracking) landed cleanly.
