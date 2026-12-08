"""Self-improvement as counted trials, judged off the training data.

A bot that adjusts its own parameters is an overfitting machine unless every
adjustment is a counted trial judged on data it was not tuned on. This module
is that accounting:

    space -> purged walk-forward windows -> one trial per (candidate, window,
    sample) -> pooled out-of-sample ranking -> a promotion verdict deflated by
    the cumulative trial count.

Promotion is ONE criterion with ONE guard, never a blended score: the pooled
out-of-sample mean R must beat the incumbent's, its t statistic must clear the
Bonferroni bar for every trial counted so far, and the green-day rate must not
regress by more than GUARD_GREEN_DAYS. A single blended score lets the search
buy win frequency with tail risk - many small wins and one huge loss - which is
the martingale failure this tree exists to refuse. Mean R is the estimable
quantity; green days is a non-regression constraint on it.

The evaluator is injected, so the whole loop is testable without MT5. It
returns per-trade records ``{"day": "YYYY-MM-DD", "R": float}`` or a plain list
of R values; a plain list is still recorded, but promotion refuses because a
green-day rate cannot be established from it. The MT5 evaluator is a later
step, so the CLI refuses to run until one is supplied.

    python selfimprove.py --space space.json --out trials.jsonl --report
    python selfimprove.py --space space.json --out trials.jsonl --report --evaluator my_eval:evaluate --bars 15000 --incumbent '{"don_n": 20}'
"""

from __future__ import annotations

import argparse
import importlib
import itertools
import json
import math
import numbers
import sys
from collections.abc import Callable, Iterable, Sequence
from datetime import date
from pathlib import Path
from typing import Any, cast

import timemachine_mt5 as tm
from strategy_spec import canonical, spec_hash
from tools.walkforward import purged_windows

Params = dict[str, Any]
Trial = dict[str, Any]
Evaluator = Callable[[Params, tuple[int, int]], Sequence[Any]]

MIN_TRADES = 30
GUARD_GREEN_DAYS = 0.02


# ------------------------------------------------------------------ primitives

def _mean(values: Sequence[float]) -> float:
    """Arithmetic mean; an empty sample has no mean, and says 0.0 (no evidence)."""
    return sum(values) / len(values) if values else 0.0


def _tstat(values: Sequence[float]) -> float:
    """One-sample t = mean / standard error; 0.0 when it is undefined.

    Fewer than two observations or zero variance cannot estimate a standard
    error. Returning 0.0 refuses the candidate instead of claiming infinite
    confidence from a degenerate sample.
    """
    n = len(values)
    if n < 2:
        return 0.0
    mean = _mean(values)
    var = sum((v - mean) ** 2 for v in values) / (n - 1)
    if var <= 0.0:
        return 0.0
    return mean / math.sqrt(var / n)


def _number(raw: Any) -> float:
    """A finite real R, or a refusal - never a silent coercion of garbage."""
    if isinstance(raw, bool) or not isinstance(raw, numbers.Real):
        raise ValueError(f"R must be a real number, got {raw!r}")
    value = float(raw)
    if not math.isfinite(value):
        raise ValueError(f"R must be finite, got {raw!r}")
    return value


def _canonical_day(raw: Any) -> str:
    """A UTC day key in canonical YYYY-MM-DD form, or "" when it is not one."""
    if not isinstance(raw, str):
        return ""
    try:
        return date.fromisoformat(raw).isoformat()
    except ValueError:
        return ""


def _sample(raw: Any) -> tuple[list[float], dict[str, float]]:
    """Validate one evaluator sample: (R values, per-day R sums).

    Each item is a number or ``{"day": "YYYY-MM-DD", "R": number}``. A sample
    that mixes day-keyed and plain values is refused: dropping the dayless
    trades would bias the green-day rate without saying so.
    """
    if not isinstance(raw, (list, tuple)):
        raise ValueError(f"evaluator must return a list, got {type(raw).__name__}")
    values: list[float] = []
    day_sums: dict[str, float] = {}
    keyed: bool | None = None
    for item in raw:
        if isinstance(item, dict):
            if set(item) != {"day", "R"}:
                raise ValueError(f"trade record must be exactly day and R, got {sorted(item)}")
            day = item["day"]
            if day != _canonical_day(day):
                raise ValueError(f"trade day must be YYYY-MM-DD, got {day!r}")
            value = _number(item["R"])
            day_sums[day] = day_sums.get(day, 0.0) + value
            if keyed is False:
                raise ValueError("evaluator mixed day-keyed and plain R values")
            keyed = True
        else:
            value = _number(item)
            if keyed is True:
                raise ValueError("evaluator mixed day-keyed and plain R values")
            keyed = False
        values.append(value)
    return values, day_sums


def _choice_key(value: Any) -> str:
    return json.dumps(value, sort_keys=True, default=str)


# ------------------------------------------------------------------ the space

class ParamSpace:
    """Named parameter choices; the grid is every combination, in sorted order.

    Sorted by name and by each choice's canonical JSON, so the same space
    enumerates the same candidates in the same order on any machine.
    """

    def __init__(self, space: dict[str, Any]):
        self.space: dict[str, Any] = dict(space)

    @classmethod
    def from_json(cls, text: str) -> ParamSpace:
        try:
            data = json.loads(text)
        except json.JSONDecodeError as exc:
            raise ValueError(f"parameter space is not JSON: {exc}") from exc
        if not isinstance(data, dict):
            raise ValueError("parameter space must be a JSON object")
        return cls(data)

    def to_dict(self) -> dict[str, Any]:
        return {name: list(choices) if isinstance(choices, list) else choices
                for name, choices in self.space.items()}

    def validate(self) -> None:
        """Refuse a space that is empty, not a list, empty, or not JSON."""
        if not self.space:
            raise ValueError("parameter space is empty")
        for name, choices in self.space.items():
            if not isinstance(name, str) or not name:
                raise ValueError("parameter names must be non-empty strings")
            if not isinstance(choices, list):
                raise ValueError(f"{name}: choices must be a list, "
                                 f"got {type(choices).__name__}")
            if not choices:
                raise ValueError(f"{name}: choices are empty")
            try:
                json.dumps(choices)
            except (TypeError, ValueError) as exc:
                raise ValueError(f"{name}: choices are not JSON-serialisable "
                                 f"({exc})") from exc

    def grid(self) -> list[Params]:
        self.validate()
        names = sorted(self.space)
        choice_lists: list[list[Any]] = []
        for name in names:
            choices = self.space[name]
            assert isinstance(choices, list)  # validate() established it
            choice_lists.append(sorted(choices, key=_choice_key))
        return [dict(zip(names, combo, strict=True))
                for combo in itertools.product(*choice_lists)]


# ------------------------------------------------------------------ evaluation

def evaluate(candidates: Sequence[Params], windows: Sequence[dict[str, Any]],
             evaluator: Evaluator, out: Path | None = None) -> list[Trial]:
    """One trial per (candidate, window, sample); none skipped, none merged.

    For every purged walk-forward window (from ``purged_windows``) each
    candidate is evaluated on the window's train indices and then its test
    indices, and each evaluation becomes one row:

        {"window", "params", "sample", "mean_R", "n", "spec_hash", "day_sums"}

    ``window`` is 1-based and ``sample`` is "train" or "test". A disappointing
    candidate is still recorded: a search that forgets its failures
    under-declares its trials. When ``out`` is given every row is appended to
    that JSONL ledger as it is produced, so a later crash cannot lose trials
    already paid for.
    """
    rows: list[Trial] = []
    handle = None
    if out is not None:
        out.parent.mkdir(parents=True, exist_ok=True)
        handle = out.open("a", encoding="utf-8")
    try:
        for number, window in enumerate(windows, 1):
            for params in candidates:
                for sample, indices in (("train", window["train"]),
                                        ("test", window["test"])):
                    values, day_sums = _sample(evaluator(dict(params), tuple(indices)))
                    row: Trial = {
                        "window": number,
                        "params": dict(params),
                        "sample": sample,
                        "mean_R": _mean(values),
                        "n": len(values),
                        "spec_hash": spec_hash(dict(params)),
                        "day_sums": day_sums,
                    }
                    rows.append(row)
                    if handle is not None:
                        handle.write(json.dumps(row, sort_keys=True) + "\n")
                        handle.flush()
    finally:
        if handle is not None:
            handle.close()
    return rows


def _pooled_mean(rows: Sequence[Trial]) -> float:
    """Mean over all trades: each row's mean weighted by its trade count."""
    n = sum(int(row["n"]) for row in rows)
    if n == 0:
        return 0.0
    return sum(float(row["mean_R"]) * int(row["n"]) for row in rows) / n


def _window_means(rows: Sequence[Trial]) -> list[float]:
    """Per-window means with at least one trade - the t statistic's sample."""
    return [float(row["mean_R"]) for row in rows if int(row["n"]) > 0]


def _green_day_rate(rows: Sequence[Trial]) -> float | None:
    """Share of UTC days whose summed R is positive, or None without day data.

    Day sums are pooled across rows, so a day straddling two windows is judged
    once on its total. A row with trades but no day keys makes the rate
    unknowable, and None is returned rather than a partial number.
    """
    sums: dict[str, float] = {}
    for row in rows:
        if int(row.get("n", 0)) <= 0:
            continue
        day_sums = row.get("day_sums") or {}
        if not isinstance(day_sums, dict) or not day_sums:
            return None
        for day, value in day_sums.items():
            sums[day] = sums.get(day, 0.0) + float(value)
    if not sums:
        return None
    return sum(1 for value in sums.values() if value > 0) / len(sums)


# ------------------------------------------------------------------ selection

def rank(trials: Sequence[Trial],
         min_trades: int = MIN_TRADES) -> list[dict[str, Any]]:
    """Candidates ranked by pooled out-of-sample mean R; ties broken by spec.

    Only ``sample == "test"`` rows count: in-sample rows are recorded but can
    never rank a candidate. A candidate under ``min_trades`` pooled trades is
    absent, not last - a noisy high mean is not a result. Each row reports
    mean R, n, t and the green-day rate.
    """
    groups: dict[str, list[Trial]] = {}
    for row in trials:
        if row.get("sample") == "test":
            groups.setdefault(canonical(row["params"]), []).append(row)
    ranked: list[dict[str, Any]] = []
    for rows in groups.values():
        n = sum(int(row["n"]) for row in rows)
        if n < min_trades:
            continue
        ranked.append({
            "params": rows[0]["params"],
            "mean_R": _pooled_mean(rows),
            "n": n,
            "t": _tstat(_window_means(rows)),
            "green_day_rate": _green_day_rate(rows),
        })
    ranked.sort(key=lambda row: (-row["mean_R"], canonical(row["params"])))
    return ranked


def select(trials: Sequence[Trial], min_trades: int = MIN_TRADES) -> Params | None:
    """The best out-of-sample candidate meeting the sample floor, or None."""
    ranked = rank(trials, min_trades)
    return ranked[0]["params"] if ranked else None


# ------------------------------------------------------------------ promotion

def _rows_for(trials: Sequence[Trial], params: Params, sample: str) -> list[Trial]:
    key = canonical(params)
    return [row for row in trials
            if row.get("sample") == sample and canonical(row["params"]) == key]


def promote(incumbent: Params, challenger: Params, trials: Sequence[Trial],
            trials_cumulative: int,
            min_trades: int = MIN_TRADES) -> tuple[bool, str]:
    """Promote on out-of-sample mean R, significance, and the green-day guard.

    ONE criterion with ONE guard, never a blended score: a single score lets a
    search buy win frequency with tail risk - many small wins and one huge loss
    - which is the martingale failure this tree exists to refuse. Mean R is the
    estimable quantity; green days is a non-regression constraint.

    All three are required: (a) pooled out-of-sample mean R strictly above the
    incumbent's, (b) the challenger's t statistic above
    ``bonferroni_z(trials_cumulative)``, (c) green-day rate at least
    incumbent's minus GUARD_GREEN_DAYS. In-sample improvement alone never
    promotes.

    The incumbent must be measured in the same trials: comparing against an
    unmeasured incumbent would silently assume 0 R. The t statistic is a
    one-sample t over the challenger's per-window out-of-sample means (the
    ledger keeps mean_R and n per window, not the raw R values).
    """
    inc_rows = _rows_for(trials, incumbent, "test")
    cha_rows = _rows_for(trials, challenger, "test")
    if not inc_rows:
        return False, "incumbent has no out-of-sample trials; evaluate it in the same run"
    if not cha_rows:
        return False, "challenger has no out-of-sample trials"

    inc_mean = _pooled_mean(inc_rows)
    cha_mean = _pooled_mean(cha_rows)
    if cha_mean <= inc_mean:
        lure = ""
        if _pooled_mean(_rows_for(trials, challenger, "train")) > \
                _pooled_mean(_rows_for(trials, incumbent, "train")):
            lure = "; it only improved in-sample, which is not evidence"
        return False, f"out-of-sample mean R {cha_mean:.3f} does not beat incumbent {inc_mean:.3f}{lure}"

    cha_n = sum(int(row["n"]) for row in cha_rows)
    if cha_n < min_trades:
        return False, f"challenger has {cha_n} out-of-sample trades; {min_trades} required"

    inc_rate = _green_day_rate(inc_rows)
    cha_rate = _green_day_rate(cha_rows)
    if inc_rate is None or cha_rate is None:
        return False, "green-day rate unavailable: the evaluator must return day-keyed records"
    if cha_rate < inc_rate - GUARD_GREEN_DAYS:
        return False, (f"green-day rate {cha_rate:.3f} is below incumbent {inc_rate:.3f} "
                       f"by more than the {GUARD_GREEN_DAYS:.2f} guard")

    t_stat = _tstat(_window_means(cha_rows))
    z_crit = tm.bonferroni_z(trials_cumulative)
    if t_stat <= z_crit:
        return False, (f"out-of-sample mean R {cha_mean:.3f} beats {inc_mean:.3f}, but "
                       f"t={t_stat:.2f} does not clear Bonferroni z={z_crit:.2f} "
                       f"at {trials_cumulative} trials")
    return True, (f"out-of-sample mean R {cha_mean:.3f} beats {inc_mean:.3f}, "
                  f"t={t_stat:.2f} clears Bonferroni z={z_crit:.2f} at "
                  f"{trials_cumulative} trials, green days {cha_rate:.3f} >= "
                  f"{inc_rate:.3f} - {GUARD_GREEN_DAYS:.2f}")


# ------------------------------------------------------------------ the ledger

def write_trials(path: Path, rows: Iterable[Trial], append: bool = True) -> int:
    """Write rows as JSONL; returns how many were written.

    Append is the default because a trial ledger is accounting: truncating it
    is how a trial count gets under-declared.
    """
    path.parent.mkdir(parents=True, exist_ok=True)
    written = 0
    with path.open("a" if append else "w", encoding="utf-8") as handle:
        for row in rows:
            handle.write(json.dumps(row, sort_keys=True) + "\n")
            written += 1
    return written


def read_trials(path: Path) -> list[Trial]:
    if not path.exists():
        return []
    return [json.loads(line) for line in
            path.read_text(encoding="utf-8").splitlines() if line.strip()]


def summary_line(trials: Sequence[Trial], min_trades: int = MIN_TRADES) -> str:
    """One line of what the ledger holds and which candidate leads it."""
    ranked = rank(trials, min_trades)
    best = "-" if not ranked else (f"{ranked[0]['mean_R']:.3f} R over "
                                  f"{ranked[0]['n']} trades")
    return (f"trials={len(trials)} "
            f"candidates={len({canonical(row['params']) for row in trials})} "
            f"windows={len({row['window'] for row in trials})} "
            f"oos_trades={sum(int(row['n']) for row in trials if row.get('sample') == 'test')} "
            f"best={best}")


# ------------------------------------------------------------------ the CLI

def _load_evaluator(spec: str) -> Evaluator:
    module_name, sep, attr = spec.partition(":")
    if not sep or not module_name or not attr:
        raise ValueError("--evaluator must be module:function")
    module = importlib.import_module(module_name)
    function = getattr(module, attr, None)
    if not callable(function):
        raise ValueError(f"--evaluator {spec}: {attr} is missing or not callable")
    return cast(Evaluator, function)


def main(argv: Sequence[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Self-improvement as counted trials.")
    ap.add_argument("--space", type=Path, required=True, help="JSON parameter space")
    ap.add_argument("--out", type=Path, required=True,
                    help="JSONL trial ledger (appended, never truncated)")
    ap.add_argument("--report", action="store_true",
                    help="print the ranked table and the promotion verdict")
    ap.add_argument("--evaluator", default=None,
                    help="module:function(params, (start, end)) -> R records")
    ap.add_argument("--bars", type=int, default=0,
                    help="total bars for the walk-forward windows")
    ap.add_argument("--windows", type=int, default=5)
    ap.add_argument("--lookahead", type=int, default=1)
    ap.add_argument("--rolling", type=int, default=None)
    ap.add_argument("--incumbent", default=None,
                    help="JSON params of the current incumbent")
    ap.add_argument("--trials-cumulative", type=int, default=None,
                    help="every trial counted so far (default: ledger + this run)")
    ap.add_argument("--min-trades", type=int, default=MIN_TRADES)
    args = ap.parse_args(argv)

    if not args.evaluator:
        print("refused: no evaluator module. The MT5 evaluator is a later step; "
              "pass --evaluator module:function to run the accounting.",
              file=sys.stderr)
        return 2
    try:
        space = ParamSpace.from_json(args.space.read_text(encoding="utf-8"))
        candidates = space.grid()
    except (OSError, ValueError) as exc:
        print(f"refused: {exc}", file=sys.stderr)
        return 2
    if args.bars <= 0:
        print("refused: --bars is required to build walk-forward windows",
              file=sys.stderr)
        return 2
    try:
        windows = purged_windows(args.bars, args.windows, args.lookahead, args.rolling)
        evaluator = _load_evaluator(args.evaluator)
    except (ValueError, ImportError) as exc:
        print(f"refused: {exc}", file=sys.stderr)
        return 2
    incumbent: dict[str, Any] | None = None
    if args.incumbent:
        try:
            parsed = json.loads(args.incumbent)
        except json.JSONDecodeError as exc:
            print(f"refused: --incumbent is not JSON: {exc}", file=sys.stderr)
            return 2
        if not isinstance(parsed, dict):
            print("refused: --incumbent must be a JSON object", file=sys.stderr)
            return 2
        incumbent = parsed

    prior = len(read_trials(args.out))
    rows = evaluate(candidates, windows, evaluator, out=args.out)
    cumulative = (args.trials_cumulative if args.trials_cumulative is not None
                  else prior + len(rows))
    print(summary_line(rows, args.min_trades))
    if not args.report:
        return 0

    ranked = rank(rows, args.min_trades)
    print(f"{'rank':>4}  {'mean_R':>8}  {'n':>5}  {'t':>6}  {'green':>6}  params")
    for position, row in enumerate(ranked, 1):
        rate = row["green_day_rate"]
        green = "-" if rate is None else f"{rate:.2f}"
        print(f"{position:>4}  {row['mean_R']:>8.3f}  {row['n']:>5}  "
              f"{row['t']:>6.2f}  {green:>6}  {canonical(row['params'])}")
    if not ranked:
        print("no candidate meets the minimum sample; no promotion verdict")
        return 0
    winner = select(rows, args.min_trades)
    assert winner is not None
    if incumbent is None:
        print(f"selected {canonical(winner)}; no --incumbent given, "
              f"so no promotion verdict")
        return 0
    ok, reason = promote(incumbent, winner, rows, cumulative, args.min_trades)
    print(f"{'PROMOTE' if ok else 'REFUSE'} {canonical(winner)}: {reason}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
