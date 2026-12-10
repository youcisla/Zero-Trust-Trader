# Zero-Trust-Trader — Repository Discovery Inventory

*Read-only audit grounding. Compiled 2026-12-10 by the discovery agent from direct
file reads. Legend: **[V]** verified by reading code/files; **[I]** inferred from
names, docs, or context. Companion documents: `docs/audit/FINDINGS_REGISTER.md`
(N1–N15 dispositions), `docs/quality/QUALITY_SCORECARD.md`.*

---

## 1. Top-level layout

```
Zero-Trust-Trader/
├── run_funnel.py          # funnel orchestrator (751 lines)
├── position_manager.py    # supervisor daemon (25.7 KB)
├── demo_pilot.py          # demo execution pilot (43.7 KB)
├── desk.py / desk_store.py / agent_brief.py   # LLM desk
├── timemachine_mt5.py     # backtester (49.7 KB)
├── tier1_universe.py / make_liquid.py / tier2_patterns.py / tier3_deep.py
├── marketdata.py / cost_model.py / strategy_spec.py / data_snapshot.py
├── trials_total.py / research_ledger.py / audit.py / kill_switch.py / process_lock.py
├── forward_log.py / news_edge.py / selfimprove.py / risk_budget.py / policy_check.py
├── place_and_close.py / stops.py / export_ledger.py / status.py / report.py / sweep.py
├── _probe_*.py            # 5 small diagnostic probes
├── run_funnel.cmd / run_rebuild.cmd / run_forward.cmd / run_digest.cmd   # schedulers
├── start_supervisor.bat / start_dashboard.bat / run_desk.local.cmd
├── strategies/registry.py # LIVE=(donchian,rsi,bollinger); LEGACY=(pullback,macd)
├── tests/                 # 117 test files + _mt5stub.py, _forward_fixtures.py
├── tools/                 # 27 read-only diagnostic tools
├── dashboard/             # Rust axum server + web/ (198KB index.html, vendored React/ECharts)
│   ├── src/{main.rs (114KB), collector.rs, health.rs, ledger.rs}
│   ├── tests/ui.test.cjs  # node --test fixture suite (31.7 KB)
│   ├── API.md, DESIGN.md, Cargo.toml, rust-toolchain.toml
│   └── target,target2,target3/   # three Rust build dirs — build clutter
├── docs/                  # ~25 top-level docs + adr/, forward/, ui-review/ (28 files), audit-2026-11-09/
├── reports/               # 765 per-scan HTML reports (run-*.html)
├── x_research/            # bookmarks.json, search JSONs, digest.py
└── .claude/ (agents, hooks, rules, skills: audit|preflight|ticket), .agents, .codex, .github/
```

**LOC by language** (excluding .git/.venv/__cache__/target*): Python 187 files /
**31,827** lines; Rust 4 files / **4,005**; Markdown 95 / 6,324; JS 899 (mostly
dashboard fixtures + vendored htm); HTML 186k lines but 765 files are generated
reports plus the 198KB single-file dashboard UI; TOML/JSON/JSONL state files
numerous. **[V]**

## 2. Runtime architecture

| Entry point | What it does | Scheduling | Key mechanics |
|---|---|---|---|
| `run_funnel.py` | Tier1→Tier2→Tier3 orchestrator via subprocesses; one log line per run | hourly `.cmd`, window-gated | Window `--window-utc 05:00-17:00Z` enforced in Python (DST-proof) (run_funnel.py:388–392, 471–474); **session matrix** narrows families: 05–08Z donchian only, 08–13Z +bollinger, 13–17Z all three (run_funnel.py:275–279); `daily_stop()` pre-scan halt (run_funnel.py:144–189); kill-switch check before anything (run_funnel.py:374–377); demo preflight (run_funnel.py:102–141); takes `funnel.lock` (run_funnel.py:454); writes `scan_progress.json` atomically (run_funnel.py:223–239); anti-sleep via `keep_awake` (run_funnel.py:521–523); modes `--preflight`, `--rebuild`, `--plan-only` |
| `run_funnel.cmd` / `run_rebuild.cmd` | Task-Scheduler launchers; intraday scan `--t-gate`; daily rebuild `--top 0 --pool 0` | scheduled (tasks `HermesMT5Funnel`, `HermesMT5Rebuild`, status.py:26) | 5 MiB log rotation w/ `.1` (run_funnel.cmd) **[V]** |
| `position_manager.py` | 24/7 supervisor: trails stop, break-even, session close; **protective-direction-only** (`next_stop`, position_manager.py:71–120); dry-run default; `--apply` honoured only with `ZTT_ALLOW_APPLY=1` (position_manager.py:59–68); MAGIC 20261105 | **not scheduled** — `start_supervisor.bat` comment forbids scheduling until a live trade exists **[V]** | writes `engine_state.<ns>.json` generations; own lock |
| `demo_pilot.py` | Demo execution layer over the `mt5_mcp` stdio bridge; open ≤1 pos/symbol, trail, 17:00 close; `--dry-run` (default) / `--once` / `--loop` | manual only **[V]** | caps MAX_OPEN=2, 3 trades/day, −3R/5-closed daily, HARD_MAX_OPEN=5 invariant (demo_pilot.py:85–90); demo-only preflight (demo_pilot.py:663–673); refuses to auto-confirm any approval-gated bridge call (demo_pilot.py:875–879, 739, 794) |
| `tier1_universe.py` / `make_liquid.py` | universe scan (tradable/open/history/spread≤%ATR filters, tier1_universe.py:48–63) then top-N by tick volume w/ spread veto + benchmark pins (make_liquid.py:37–44) | via `--rebuild` | ~35 min whole-universe cost |
| `tier2_patterns.py` / `tier3_deep.py` | vectorised trigger scan → deep test, two gates, corr-dedupe, writes `tier3_results.json`, owns ledger line (tier3_deep.py:47–89) | per-scan | exit 2 = clean stand-down (run_funnel.py:655–658) |
| `forward_log.py` | `record`/`settle` shadow signals for FORWARD-0001; settle before record; benign exits 3/4 | 15-min `run_forward.cmd` | lock-refusal aware (run_forward.cmd comments) |
| `agent_brief.py` | runs the 4-agent desk; `--window-only` exits outside 05–17Z | scheduled local launcher `run_desk.local.cmd` (absolute paths, git-excluded) **[V]** | |
| `run_digest.cmd` | `status.py` → `claude -p ... --tools "Read" --max-turns 4` advisory digest | scheduled | model may only read; cannot act **[V]** |
| `dashboard` (Rust axum) | file-tailing monitor, `cargo run --release` → :8787 | manual / `start_dashboard.bat` | see §8 |
| `status.py`, `trials_total.py`, `manual_safety_smoke.py`, `_probe_*.py` | read-only diagnostics | manual | |

**Daemon vs one-shot**: only `position_manager.py` (optional) and `demo_pilot.py
--loop` are daemons; the funnel is one-shot per scheduler fire; dashboard is a
long-lived server. **[V]**

## 3. Data architecture

| Store | Location / schema highlights | Producer → Consumer | Retention |
|---|---|---|---|
| `funnel_history.log` | append-only, `ts \| universe=… total_tests=… scan_id=… spec_hash=… data_hash=… sig=…` (tier3_deep.py:47–89) | tier3_deep → trials_total/status.py/dashboard `ledger.rs` | grows forever; HMAC chain (`ZTT_LEDGER_KEY`), anchor `ledger_head.json` advanced atomically with append (tier3_deep.py:84–89) **[V]** |
| `research_history.log` + `research_summary.json` | same signing primitives (research_ledger.py:57–70) | research_ledger context managers → dashboard | gitignored **[V]** |
| `audit.jsonl` | `{ts,event,…}`; `write()` never raises, `allow_nan=False` (audit.py:24–40) | every deciding script → dashboard/audit rail | append-only |
| `trades.csv` | `closed,symbol,side,entry,exit,stop,hold_hours` (export_ledger.py:28) | export_ledger/human → `daily_stop()` | canonical, private; exports immutable under `exports/` (export_ledger.py:1–7) |
| `stops.json` | ticket→stop map, validated (stops.py:26–43) | order paths via `stops.record()` → export_ledger | |
| `engine_state.<ns>.json` | `{ok,error,generated_utc,account{login,server,balance,equity,currency,leverage},positions,actions,session_close_due,applied}` (sample read) **[V]** | position_manager → dashboard | fresh generation per tick; accumulation unbounded (see §13) |
| `scan_progress.json` | `{scan_id,stage,status,updated_utc,…}` atomic tmp+replace (run_funnel.py:223–239) | run_funnel → dashboard | overwritten |
| `tier1_universe*.json`, `liquid_universe.json`, `tier2_candidates.json`, `tier3_results.json` | pipeline artifacts; tier2/3 carry `scan_id` binding; run_funnel refuses stale artifacts by mtime + scan_id (run_funnel.py:661–679) **[V]** | tiers → next tier, dashboard | timestamped universes accumulate (9 copies present) |
| `desk_history.sqlite` | tables `runs(id,generated_utc,model,facts_sha,status,prompt_tokens,completion_tokens)`, `answers(run_id,role,status,headline,payload)` (desk_store.py:36–57) | desk → dashboard export | KEEP=5000 rows; redacts paths + 8-digit logins (desk_store.py:63–76) |
| `desk_history.json` / `agent_notes.json` / `desk_journal.jsonl` | JSON view (24 runs) / last-run snapshot / append journal | desk_store/desk → dashboard | |
| `demo_pilot.jsonl` | `ts,event(…placed/closed…),ticket,symbol,side,entry,stop,exit,r,reason` (demo_pilot.py:92–94) | demo_pilot only — never touches funnel ledgers **[V]** | |
| `docs/forward/signals-0001.jsonl` + `FORWARD-0001.json`(+`.ots`) | open/close events, spec-hash stamped; strict event validation (forward_log.py:50–88) | forward_log → human review | append-only, locked |
| `news_edge_trials.jsonl` | one row per (stance,horizon) trial (news_edge.py:55) | news_edge | |
| `dashboard_scan.jsonl`, `dashboard_heartbeat.json` | dashboard's own journal + 4 s heartbeat (main.rs:124–135, 701–709) | dashboard → deadman | |
| `idempotency.db` (+wal/shm) | external bridge's approval/idempotency store **[I]** (only referenced in `check_public` ignore list, check_public.py:15) | mt5_mcp bridge | |
| `reports/run-*.html` | per-scan report naming code SHA + trials + permutations (report.py; README:340–356) | report.py → dashboard `/api/report/latest` | 765 files, unbounded |
| `sweep_history.json`, `candidate_metrics.jsonl`, `my_market_watch.json`, `.coverage*` | tool artifacts | tools | gitignored **[I]** |

## 4. Trading & quant

- **Strategies** (strategies/registry.py:13–14 **[V]**): LIVE = `donchian` (20-bar
  channel + EMA50/200 trend gate), `rsi` (RSI-14 crossing into <35/>65),
  `bollinger` (close crossing out of 2.0σ, **faded**). LEGACY `pullback`, `macd`
  quarantined — `analyse()` CLI refuses them (`choices=list(LIVE)`,
  timemachine_mt5.py:1066). N8 closure verified.
- **Time Machine core** (timemachine_mt5.py): slot-pool of OHLC ratios by cycle
  bucket (hour/half-hour/weekday, lines 110–120); stop checked **before** target
  inside each bar (conservative, doc lines 10–12); outcomes target/stop/session/
  horizon; R multiples; exit policy **imported from the supervisor**
  (`position_manager.Cfg/next_stop`, lines 51–54) so backtest == live exits;
  `source_provenance()` hashes 9 source files + git SHA (lines 74–90).
- **Significance**: `bonferroni_z()` two-sided union bound (timemachine_mt5.py:104–107);
  bar derived from **cumulative** trials (`trials_total.required_trials`,
  run_funnel.py:623–637); `--t-gate` swaps win-rate z for one-sample t on mean R with a
  non-positive-expectancy refusal (README:128–134); **permutation null** random-entry,
  same costs/exits, `PERMUTATIONS=1000` CLI-locked `choices=[1000]`
  (run_funnel.py:409–411); **`--seed` locked `choices=[19]`** (tier3_deep.py:162–166) —
  N1 step-1 fix verified in code; `tests/test_gate_immutability.py`,
  `test_gate_calibration.py` exist **[V]**.
- **Trials accounting** (trials_total.py): `LEGACY_TRIALS=2205` frozen; per-scan
  identity = scan_id + spec_hash + data_hash merge-max, refusing double counts
  (lines 47–116); TRIALS_RECONCILED rows repair crashed scans under verified
  signature (lines 94–106); `spec_hash` from frozen StrategySpec incl. seed/gate/cost
  version (strategy_spec.py:36–62) — **N2 closure verified**.
- **Monte Carlo**: `build_pool`/`simulate` fixed-barrier scenario, default
  `replays=0` in `analyse()` (timemachine_mt5.py:905, 1003) — off the default gate
  path; CLI prints it as a "SEPARATE FIXED-BARRIER SCENARIO" (line 1120). **[V]**
- **Position sizing**: fixed 0.01 lots (demo_pilot DEFAULT_VOLUME;
  `max_loss_at_stop` timemachine_mt5.py:834). **P&L math**: R =
  (exit−entry)/|entry−stop|; `daily_stop` rebuilds today's R and refuses unreadable
  rows rather than skipping (run_funnel.py:144–189). Account-level book:
  `risk_budget.py` (open risk %, per-class heat, margin level, gap stress; LIMITS at
  lines 23–24; unknown book ⇒ refusal).
- **Costs**: `cost_model.py` `cm-v1` — validated live spread (scalable) + per-side
  slippage; commission/swap recorded but **refused on the gate path**
  (`gate_ready()` raises) because the null doesn't pay them (cost_model.py:42–47);
  `tools/cost_stress.py` 0.5–3× spread × 0–1 slippage;
  `data_snapshot.bars_fingerprint()` hashes OHLC+t (data_snapshot.py:19–36).
- **Validation surfaces**: `tests/` (117 files: parity, gate calibration, t-gate,
  indicators zero-range, statistics, edge suites) **[V]**; tools
  `validation_crosscheck.py` (PSR vs skfolio oracle), `leakage_audit.py`,
  `walkforward.py`, `stability.py`, `bootstrap_ci.py`, `forward_power.py`,
  `selfimprove.py` (purged walk-forward promotion with green-day guard,
  MIN_TRADES=30, GUARD_GREEN_DAYS=0.02, selfimprove.py:51–53).

## 5. Risk & safety

- **Kill switch** **[V]**: `KILL_SWITCH` marker at tree root **or** `ZTT_KILL_SWITCH=1`
  env (kill_switch.py:21–33); exit code 78 `EXIT_KILLED`; checked at the start of
  **every** unit of work: run_funnel._main (run_funnel.py:374), preflight_report
  (run_funnel.py:309), `run()` subprocess guard (.ztt-maintenance too,
  run_funnel.py:200–201), position_manager, and dashboard (main.rs:433–442 — the
  dashboard only *reports* it, never writes it).
- **Daily halt** **[V]**: −3R realized or 5 closed trades per UTC day
  (run_funnel.py:56–57, 184–188), computed pre-scan, unreadable row ⇒ refuse.
- **Demo-only gating** **[V]**: `preflight_check` requires server name containing
  "demo", `trade_mode==0`, and numeric `MT5_EXPECTED_LOGIN` match — unset pin
  **refuses** (fail-closed, run_funnel.py:113–130). Same rule in demo_pilot.py:663–673.
- **Duplicate-execution prevention** **[V]**: `process_lock.py` OS locks
  (msvcrt/fcntl), process-lifetime, legacy-lease window, ancestor-inheritance via
  `ZTT_FUNNEL_PARENT` + Toolhelp32 walk (process_lock.py:124–176); locks:
  `funnel.lock`, `position_manager.lock`, `research_history.lock`, forward-log lock.
- **Supervisor role** **[V]**: may modify stops (protective direction only) and close;
  never open/enlarge; `next_stop()` is the single enforcement point
  (position_manager.py:71–120) with a 3,000-case property test.
- **Human-in-the-loop / consent gates** **[V]**: (1) human types literal `APPROVED`;
  (2) external bridge consent gate — single-use token, idempotency keys, JSONL audit
  (README:31–44); policy in **`config.toml`** (gitignored) with `auto_approve_notional`,
  `max_notional_per_trade`, `max_orders_per_minute` — `policy_check.py` replays the
  bridge's `requires_approval` expression and **hard-stops if the threshold is
  ≤0/None** (policy_check.py:35–47). demo_pilot refuses to auto-confirm any bridge
  call that returns a `request_id` (approval pending) — orders, stop updates, session
  closes (demo_pilot.py:739, 794, 875–879). Supervisor `--apply` needs
  `ZTT_ALLOW_APPLY=1` **in the launching shell** (position_manager.py:59–68).
- **Authorization boundaries**: no order path exists in this repo for entries
  (README:113–116); `place_and_close.py` is a one-shot, human-run, demo-only script
  over the bridge (hardcoded SL/TP, drift abort MIN_CLEARANCE_PTS=50,
  place_and_close.py:26–30); `ACCOUNT_CONTRACT.md` states "Real-money orders —
  **never**, not by any component, any flag" (ACCOUNT_CONTRACT.md:23).
- **Maintenance/freeze**: `.ztt-maintenance` marker refuses scans and subprocesses
  (run_funnel.py:135–136, 200–201, 442–444).

## 6. AI / agents

- **Four desk roles** (desk.py:11–22): scout (RSS→symbols), skeptic (adversarial
  stats), chief (synthesis), jury (last voice; `size_lots` policed to 0.01).
  **Core safety rule: an agent may not introduce a number** — `_NUM` regex +
  `uncited()`/`_validate_note()`/`_guard()` reject any figure not renderable from the
  handed artifact (desk.py:349–404, 466; tests test_desk_citations.py) **[V]**.
- **Providers/models**: DeepSeek `https://api.deepseek.com/chat/completions`, model
  pinned to **`deepseek-flash`** (alias drift proven, desk.py:43–47); key
  `DEEPSEEK_API_KEY` env→.env (desk.py:63–75). HTTPS enforced, redirects refused,
  90 s hard cap (caller may lower only), 256 KB response cap (desk.py:202–236).
  Rules prompt = `DESK.md` first 4000 chars with built-in fallback (desk.py:242–252);
  artifacts truncated to 6000 chars each (DIGEST_LIMIT).
- **JEV decision model** **[V]**: OpenRouter `https://openrouter.ai/api/alpha/decisions`,
  model **`typesafe/jev-1.14`**; typed questions only — `attention`
  (show/stand_down/escalate) and `grounded` (supported/unsupported) with probabilities
  (desk.py:96–119); **toggle**: `ZTT_JEV` env/.env wins, else
  `desk.toml [decisions] jev_enabled` (desk.toml:16–17 currently true), unparseable ⇒
  off; disabled layer makes no network call (desk.py:171–177); purely advisory —
  never read back into verdict/size/gate (desk.py:164–169). Key: `OPENROUTER_API_KEY`.
- **Token accounting**: sqlite `runs.prompt_tokens/completion_tokens`
  (desk_store.py:43–44); JEV `usage` echoed (desk.py:190–191); dashboard shows
  per-role spend.
- **Grounding**: facts digest built from repo artifacts (desk.digest); guard checks
  every rendered numeric form (thousands separators, date scrubbing) against the
  source text; scout feed config in `desk.toml` (BBC business + investing.com RSS
  **[V]**); scheduled by `agent_brief.py --window-only` (billed hours = scan hours).
- **Digest agent**: `run_digest.cmd` shells `claude -p` with `--tools "Read"
  --max-turns 4` over `status_digest.out`; prompt forbids inference and orders **[V]**.

## 7. Integrations

- **MT5**: `MetaTrader5==5.0.6231; sys_platform=="win32"` (requirements.txt);
  `marketdata.py` is the single fetch path — closed-bar discipline
  (`copy_rates_from_pos` forming-bar exclusion) and self-calibrated `broker_offset()`
  from a 4-symbol tick probe set with stale-probe fail-closed behaviour
  (marketdata.py:63–88) **[V]**; `MetaTrader5.pyi` stub-declares the terminal surface
  for pyright.
- **mt5_mcp bridge** (external, not in this tree): MCP-over-stdio
  `python -m mt5_mcp serve`; interpreter via `ZTT_BRIDGE_PYTHON` (demo_pilot.py:54–60);
  consent store is in-memory per process, so place→confirm share one connection
  (demo_pilot.py:108–114); policy exercised by `policy_check.py` (see §5). CI cannot
  resolve it (pyright ignore comments, policy_check.py:16–21) **[V]**.
- **MCP servers config** (`.mcp.json`, gitignored — verified `.gitignore:113`): two
  HTTP MCP servers on 127.0.0.1 (`metaeditor` :22345, `terminal` :22346) using **a
  static Bearer token stored in plaintext in that file** (value withheld here).
  Flag: local secret hygiene issue — see §13.
- **Market data policy**: broker's own feed only; TradingView explicitly refused on
  ToS grounds (README:264–275) **[V]**.
- **News capability** (commit `9f16f5b "news"`, 2026-12-08 — added news_edge.py,
  selfimprove.py, demo_pilot expansion, ACCOUNT_CONTRACT.md **[V]**): `desk.py` scout
  parses RSS/Atom via stdlib `xml.etree` (`headlines()`, desk.py:695–709, feeds from
  desk.toml); `news_edge.py` then joins scout items from `desk_history.sqlite`
  (read-only URI, news_edge.py:64–81), measures forward returns per
  (stance, horizon∈{1,4,24h}) cell with a permutation null (item re-timed to random
  bars of its own symbol) and a stationary-bootstrap 95% CI; MIN_ITEMS=10; every cell
  is a trial appended to `news_edge_trials.jsonl` and compared against the Bonferroni
  bar; verdict vocabulary limited to "no evidence"/"candidate for a prospective test"
  (news_edge.py:1–26) **[V]**.
- **OpenTimestamps**: `FORWARD-0001.json.ots` — external timestamp of the frozen
  forward spec **[V]**.
- **Credentials** (names only, never values **[V]**): `MT5_EXPECTED_LOGIN`,
  `ZTT_LEDGER_KEY`, `DEEPSEEK_API_KEY`, `OPENROUTER_API_KEY`, `ZTT_ALLOW_APPLY`,
  `ZTT_KILL_SWITCH`, `ZTT_PYTHON`, `ZTT_BRIDGE_PYTHON`, `ZTT_JEV`,
  `ZTT_FUNNEL_PARENT`, CI secret `ZTT_PRIVATE_IDENTIFIER`. `.env` at root is
  gitignored; `.env.example` documents the first three.

## 8. API surface (dashboard, axum)

- **Routes** (main.rs:1353–1368 **[V]**): `GET /` (embedded single-file UI),
  `/architecture` (ETag'd Archify map), `/api/snapshot`, `/api/meta`,
  `POST /api/scan`, `/api/logs/{which}` (bounded 4 MB newest excerpt with truncation
  metadata), `/api/report/latest`, `/ws`, `/vendor/*` (hash-pinned React/ECharts from
  PROVENANCE.json).
- **Host/Origin policy** **[V]**: middleware `local_headers` requires exactly one
  Host **and** one Origin header; Host must equal `localhost:{port}` or
  `127.0.0.1:{port}`; Origin must match `http://{allowed}`; anything else ⇒ 403
  "local Host and Origin required" (main.rs:891–910). Sandboxed report iframe runs
  with `allow-scripts` but no `allow-same-origin`, so its `Origin: null` is refused
  (main.rs:849–853).
- **POST /api/scan guard** **[V]** — the only write: `scan_write_allowed` requires
  `sec-fetch-site: same-origin|none` **and** a constant-time compare of
  `x-ztt-token` against a per-process token served by `/api/meta` (same-origin only;
  a browser form cannot set the header) (main.rs:76–119). Handler adds: 409 via
  atomic `scan_running` CAS (two concurrent POSTs both passed the fast path once —
  fixed), 429 5 s debounce, 503 if script missing; spawns `run_funnel.py
  --window-utc 05:00-17:00 --t-gate` with **no arguments** ("the button runs exactly
  what the scheduler runs"); the ledger byte-length before/after + child exit code
  determine the honest outcome (`scan_outcome`, main.rs:961, 1067–1097); every
  attempt is journalled to `dashboard_scan.jsonl`.
- **Streaming** **[V]**: `/ws` pushes the snapshot on change (1 Hz file check),
  re-sends every 4 s regardless ("a quiet tree must not look like a dead feed"),
  server pings 15 s, connected-client cap, snapshot sizes 130–300 KB; equity/balance
  history is an **in-memory ring** (2 h@1 s, 48 h@30 s, 14 d@5 min, LTTB
  downsampled) — nothing persisted, gaps render as absence not zero
  (collector.rs:1–60).

## 9. Tests & quality

- **Run commands** **[V]**: Python — `python tools/run_tests.py` (installs
  `_mt5stub`, blocks non-loopback sockets, emits GitHub `::error::` annotations;
  tools/run_tests.py:35–57). Dashboard — `node --test dashboard/tests/ui.test.cjs`
  (Node 26.12.1 pinned in `.nvmrc`) and `cd dashboard && cargo test --locked`.
  Local gate: `python tools/check_all.py`.
- **117 Python test files** in `tests/` (notable: test_parity, test_gate_calibration,
  test_gate_immutability, test_math, test_safety, test_position_manager + _edges,
  test_ledger/_anchor, test_trials_total*, test_demo_pilot (31 KB), test_desk*
  (34.7+33+ KB), test_forward_log_* (4 files), test_news_edge, test_selfimprove)
  **[V]**.
- **CI** (`.github/workflows/ci.yml` — single `CI` workflow, 3 jobs **[V]**):
  - Job **`test`** (matrix ubuntu 3.12/3.13/3.14 + windows 3.14, 20 min): pyright
    blocking (ubuntu/3.14); `tools/check_public.py` secret/path guard (with
    `ZTT_PRIVATE_IDENTIFIER` secret); `tools/check_docs.py`; `run_tests.py
    --annotate`; `ruff check --no-cache .`; `ruff format --check` on the formatted
    subset; **branch coverage: aggregate floor `--fail-under=89`** plus **per-file
    floors** `position_manager.py:95 tier2_patterns.py:95 make_liquid.py:95
    timemachine_mt5.py:95 trials_total.py:85 desk.py:95 run_funnel.py:95
    marketdata.py:95 backup_market_watch.py:95 desk_store.py:95 report_funnel.py:95
    forward_log.py:90 tier1_universe.py:95 strategy_spec.py:95 policy_check.py:95`;
    `node --test dashboard/tests/ui.test.cjs`; `pip-audit -r requirements.txt -r
    requirements-dev.txt`; `tools/build_public.py --check`. All actions SHA-pinned;
    concurrency cancels superseded runs.
  - Job **`rust`** (ubuntu, 30 min): toolchain from `dashboard/rust-toolchain.toml`;
    `cargo build --release --locked`, `cargo test --locked`, `cargo fmt --check`,
    `cargo clippy --locked -- -D warnings`; `cargo-llvm-cov` 0.9.4 +
    `tools/check_rust_coverage.py` **per-module line-coverage floors**; `cargo audit`
    (pinned 0.23.0 for CVSS 4.0).
  - Job **`rust-windows`**: `cargo test --locked` on the shipping platform.
- **Lint/format config** **[V]**: `ruff.toml` (correctness rule subset
  E9/F/F8x/B015/B018/W605…, target py312); `pyrightconfig.json` (basic mode,
  blocking, excludes tests/dashboard); `.pre-commit-config.yaml` (local ruff check +
  format hooks); `docs/COVERAGE.md` records floors + "terminal condition".

## 10. Automations

- **Windows Task Scheduler** (registration is a human step; launchers exist **[V]**):
  hourly `run_funnel.cmd` (window+`--t-gate`), daily `run_rebuild.cmd`, ~15-min
  `run_forward.cmd` (settle→record; benign lock exits retried), scheduled desk
  watcher `run_desk.local.cmd`, digest job `run_digest.cmd`. `start_supervisor.bat`
  explicitly says **do not schedule** yet. Task names `HermesMT5Funnel`/
  `HermesMT5Rebuild` queried by status.py:26; forward task `HermesMT5ForwardLog`
  named in run_forward.cmd **[I]**.
- **Hooks**: pre-commit ruff (local); no other git hooks found.
- **Queues/event handlers**: none — the architecture is file-tailing + scheduler,
  deliberately no IPC **[V]**.
- **Duplicate-execution prevention**: OS process locks everywhere (§5);
  dashboard-side CAS + debounce; `--lock-held` flag lets pipeline children inherit
  the parent's funnel lock; research ledger adds a thread mutex on top of the file
  lock (research_ledger.py:36–41).
- **Sleep/rotation**: `keep_awake` ES_SYSTEM_REQUIRED during scans (keep_awake.py);
  5 MiB `.out` rotation with `.1` in every launcher; `backup_market_watch.py`
  snapshots Market Watch selections.

## 11. Ops & observability

- **Logging**: one-line ledger rows, `audit.jsonl` never-raises event trail,
  per-process `.out` files, `position_manager.log`; everything newest-first in the UI
  with bounded tails **[V]**.
- **Ops dashboard**: alert rail **derived server-side only** (`health.rs` — file ages
  for 9 tracked artifacts, maintenance marker, kill switch, staleness ages; absence
  renders `null`/`—`, never 0) **[V]**; nine-stage pipeline canvas with per-edge
  counts; frozen-snapshot button for live scans (README).
- **Health checks**: `dashboard_heartbeat.json` (4 s); `tools/deadman.py` —
  external-failure-domain liveness over engine state (900 s), dashboard heartbeat
  (30 s), newest scan (2700 s, weekday 05–17Z expectation), `--check` exits 1 when
  stale, never alerts or restarts by itself (deadman.py:1–15, 29, 78–80) **[V]**.
- **Alerts**: no external notification channel in-tree (N11 residue); deadman is the
  hook for one **[V]**.
- **Backups/anchors**: `tools/anchor_ledger.py` emits/verifies signed ledger
  statements for another failure domain; `tools/build_public.py` sanitized release
  copies; `export_ledger.py` immutable range exports; OpenTimestamps on the forward
  spec; no automated off-box encrypted backup loop verified **[V for tools / I for
  absence of automation]**.

## 12. Docs map

Root: `README.md` (system + gates + guarantees); `AGENTS.md` (change rules, gates,
§1 execution authority); `ACCOUNT_CONTRACT.md` (owner's one-page account decisions,
2026-12-07 answers); `DESK.md` (agent rules — the desk prompt); `SECURITY.md`
(threat model); `CONTRIBUTING.md`; `CHANGELOG.md`; `DISCLAIMER.md`; `TRIALS.md`
(historical trial table); `BOTLAB_COMMAND.txt` (ledger/backtest workflow); `LICENSE`
(MIT). Dashboard: `API.md` (route/snapshot contract), `DESIGN.md` (design tokens).
docs/: `TRIALS.md` (significance-bar math); `SIZE-AND-RUIN.md` (can 50 EUR → 1000
EUR: no); `LINEAGE.md` (TradeBot→V2→this); `AUTONOMY.md` (what runs unattended);
`OPERATIONS.md` (ops/recovery); `ALTERNATIVES.md` (charting platforms rejected);
`PRIOR-ART.md` (36 KB survey); `OPEN-HF-SURVEY.md`; `STRATEGY-PROMOTION.md`
(research→promotion policy); `RESEARCH-LANE.md`; `COVERAGE.md` (floors, terminal
condition); `VENDOR-PROVENANCE.md`; `DESIGN_SYSTEM.md`; `UI_UX_AUDIT.md`,
`UI_IMPROVEMENT_PLAN.md`, `UI_VALIDATION_REPORT.md` (45/45 UI tests, residual CLS/
virtualisation); `audit-2026-11-09/` (13 files), `audit-2026-11-11.md`,
`audit-2026-11-12-{cli,dashboard,gemini}.md`, **`audit-2026-12-04.md`** (N1–N15 +
5-phase plan); `adr/0001-seed-and-run-identity`, `0002-research-trials`,
`0003-cost-model`; `forward/FORWARD-0001.{md,json}`(+`.ots`), `signals-0001.jsonl`,
`allowed_signers`; `ui-review/` (28 design-review docs); `architecture.archify.json`;
plus this planning set: `planning/{MASTER_PLAN,PROGRESS}.md`,
`quality/QUALITY_SCORECARD.md`, `research/EXTERNAL_RESEARCH.md`.

## 13. Known debt & limitations

- **TODO/FIXME/HACK**: zero matches across all Python (root, tools, strategies)
  **[V]** — debt is tracked in audit/ADR docs instead of comments.
- **`.mcp.json` plaintext Bearer token** on disk for the two local MCP servers
  (gitignored, but a static shared secret readable by any local process/user profile
  malware) **[V]**.
- **Absolute-path / machine-specific artifacts**: `place_and_close.py` hardcodes the
  interpreter path and literal SL/TP prices (one-shot script); `run_desk.local.cmd`
  hardcodes user paths (git-excluded); `pyrightconfig.json` excludes
  `place_and_close.py` and `sweep.py` from type-checking **[V]**.
- **Unbounded growth**: `funnel_history.log` append-forever; 765 `reports/*.html`;
  timestamped `tier1_universe_*.json`; `engine_state.<ns>.json` generations (two
  orphans from Nov 9 still present) **[V]**.
- **Live-trading capability & gating**: no entry-order path exists in this repo
  **[V]**; demo-order capability exists in `demo_pilot.py`/`place_and_close.py` and is
  gated by: demo-server-name preflight, account pin, bridge consent gate (config.toml,
  external), refusal to auto-confirm approval-requiring calls, caps in code (incl.
  `HARD_MAX_OPEN=5` even under `--no-caps`), and no scheduler entry. Live money is
  blocked by policy + bridge deployment, **not** by anything this tree can prove (N9)
  **[V]**.
- **Audit N1–N15 disposition** (docs/audit-2026-12-04.md:99–277; verified in code
  where noted):
  - **N1** seed re-runs — **step-1 fixed**: `--seed` locked `choices=[19]`
    (tier3_deep.py:166) + ADR 0001; content-derived seed (step 2) **not implemented**
    (seed is still a CLI literal) **[V]**.
  - **N2** run identity — **fixed**: `strategy_spec.py` spec_hash + data manifest hash
    recorded in ledger rows; trials priced by scan_id+hashes (trials_total.py:47–56);
    ADR 0001. Note: `data_hash` covers the Tier-2 **artifact**, not raw bar bytes
    (strategy_spec.py:12–14; raw snapshots are declared Phase 2;
    `data_snapshot.bars_fingerprint` exists but is identity-only) **[V]**.
  - **N3** research selection outside ledger — **fixed**: `research_ledger.py`
    HMAC-chained, lock-serialised, summary view; wrapped tools exist (sweep.py imports
    it; batch_backtest/edge_decay et al. per README) + ADR 0002 **[V]**.
  - **N4** untouched eval set / forward contract — **partially**: FORWARD-0001 frozen
    spec + hash verification (`strategy_spec.check_forward_spec`), `.ots` timestamp,
    `forward_log.py` record/settle with strict event validation, `forward_power.py`
    sample sizing, `selfimprove.py` walk-forward off-training-data promotion. A
    *held-out price series* untouched by all tuning still doesn't exist (deep test
    keeps re-reading the same rolling windows) **[V]**.
  - **N5** cost model — **partially**: versioned `cost_model.py` cm-v1 (spread +
    slippage symmetric, zero-cost impossible), `tools/cost_stress.py`; commission/swap
    still refused on the gate path (documented as asymmetric), no TCA from raw ticks
    (Phase 2), `trades.csv` still cannot carry fees **[V]**.
  - **N6** anchor independence — **partially**: anchor advanced atomically with
    append; `tools/anchor_ledger.py` cross-domain statements exist; external anchor
    publication/restore drill not evidenced in-tree **[V/I]**.
  - **N7** test strength — **largely fixed**: 89% aggregate + 15 per-file floors incl.
    money paths at 95%; pyright blocking; mutation testing/property-based testing
    beyond the 3,000-case supervisor sweep **not found** **[V/I]**.
  - **N8** legacy strategies — **fixed**: `strategies/registry.py` LIVE/LEGACY
    quarantine; `analyse()` CLI refuses unregistered families; MC off default path
    (`replays=0`) **[V]**.
  - **N9** supply-chain/bridge — **partially**: pinned pip-audit + cargo-audit in CI,
    SHA-pinned actions, vendored-JS PROVENANCE; requirements are version-pinned
    **without hashes** (requirements.txt read — no `--require-hashes`), no SBOM/signed
    release/branch-protection proof, bridge outside CI **[V]**.
  - **N10** dashboard assurance — **partially**: per-process CSRF token +
    constant-time compare + Sec-Fetch-Site now implemented (closes the CSRF hole);
    Playwright view-state verification documented in docs/UI_VALIDATION_REPORT.md;
    the app is still an **inline script** in a 198 KB HTML file (CSP `unsafe-inline`
    state not re-verified this pass; no axe/ZAP in CI) **[V for guard / I for CSP]**.
  - **N11** backup/alerting — **partially**: `deadman.py` + heartbeat + anchor tool
    exist; no external pager/encrypted off-box backup automation in-tree **[V]**.
  - **N12** account-level risk — **fixed (read-only)**: `risk_budget.py` with explicit
    LIMITS and unknown-book refusals; `daily_stop` hardened **[V]**.
  - **N13** hygiene — **partially**: ADRs 0001–0003 exist, per-file floors done;
    `docs/MODEL-RISK.md` and `security.txt` **absent** (docs listing verified) **[V]**.
  - **N14** external validation oracle — **addressed**: `tools/validation_crosscheck.py`
    (direct PSR formula + skfolio in separate `requirements-validation.txt` venv;
    absence reported, never a pass); `tools/leakage_audit.py` adopted **[V]**.
  - **N15** licence/provenance gate — **addressed**: `docs/VENDOR-PROVENANCE.md`,
    separate validation venv, permissive-only production deps (requirements.txt
    verified) **[V]**.
- **Fragile patterns**: number-grounding for desk notes is string-render matching (an
  LLM could phrase numbers in words — mitigated by typed JEV layer and tests, but not
  airtight); dashboard scan token derives from `RandomState` (SipHash, not CSPRNG —
  acceptable local threat model, worth noting) (main.rs:82–90); `status.py` prints
  scheduled-task state from `schtasks` text parsing **[V/I]**.

## 14. Open questions (ranked, for a principal architect)

1. **Bridge assurance (N9) is the live boundary.** The repo proves its own gates but
   cannot prove the `mt5_mcp` deployment: consent-gate config, bridge version
   pinning, and CI-less bridge code are the single largest unverified surface between
   the agent and money. Investigate bridge attestation and a conformance job.
2. **Content-derived permutation seed (N1 step 2)**: the seed is still a caller-locked
   literal; derive from data/spec hash per ADR 0001 to kill the residual "same bars,
   different null" class and re-baseline the gate epoch.
3. **Ledger anchor automation (N6)**: is `anchor_ledger.py` actually run/published
   off-box on a schedule, and has a restore drill happened? The chain is only as
   independent as that operational habit.
4. **Raw-bar data provenance (N2/N5 Phase 2)**: `data_hash` prices the Tier-2
   artifact, not the served bars; `bars_fingerprint` exists but isn't persisted into
   evidence. Persist bar snapshots to bind verdicts to exact series.
5. **Dashboard CSP/unsafe-inline + real-browser E2E (N10 residue)**: confirm current
   CSP header state, externalize the inline app script, and promote the ad-hoc
   Playwright script into CI.
6. **Scheduler ground truth**: which Task Scheduler entries exist *today* (funnel
   hourly? forward 15-min? desk? digest?) and do their cadences match docs? status.py
   queries only two task names.
7. **Unbounded artifacts**: `engine_state` generation rotation, `funnel_history.log`
   compaction policy (append-forever vs the 512 KB tail readers), and reports/
   retention.
8. **`.mcp.json` static bearer token**: rotate to per-process or env-injected auth;
   both local MCP servers share one secret.
9. **Commission/swap asymmetry on the gate path**: when will a symmetric cost model
   (null pays the same) replace the diagnostic-only shading in `cost_stress.py`?
10. **Desk guard evasion surface**: numeric-citation guard is render-based; consider
    semantic checks (unit-aware parse, JEV `grounded` cross-check as a hard signal
    rather than advisory display).
