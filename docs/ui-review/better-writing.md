# UI review - better-writing (npx ui-skills get better-writing)

## Score: 7/10

| Rule | Verdict | Evidence |
| --- | --- | --- |
| Inventory the strings first | partial | copy lives inline in index.html and in Rust constants; there is no locale file to list |
| One voice, one vocabulary | **finding** | the same idea is named several ways: `STAND DOWN` (verdict), "stood down", "stand-down", "stand down" in prose and code comments |
| Tone flexes with stakes | pass | monitor copy is neutral; refusals are calm; no playfulness on risk |
| Address the reader directly | pass | "run with --rebuild first", "no scan progress recorded on this tree yet" |
| Plain words over clever | pass | operator jargon (`R`, `z`, `bar`) is the domain's plain words |
| Empty states give a way forward | partial | "run with --rebuild first" does; "no scan progress recorded on this tree yet" does not say what to do |
| Build strings whole | unverified | no i18n layer, so nothing to check |

## Findings

1. **Vocabulary drift** on the central concept: one verdict, four spellings. Pick one (the display form `STAND DOWN`) and use it everywhere, referring to the machine token only in code.
2. The progress empty state names the absence but not the action - add "start one from the scan button" or similar.
3. Middle-dot meta strings ("demo · read-only") are a habit, not a voice - also flagged by frontend-design.

## Why no fix was applied

The vocabulary fix is a many-file rewrite (UI strings, Rust constants, docs) and the empty-state fix needs its exact line; both need a grep-and-review pass with the suite as a guard, which this session's remaining context cannot do safely. Documented, not applied.
