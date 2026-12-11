/* Fixture tests for the dashboard's pure helpers.
 *
 * The block between the BEGIN/END markers in web/index.html is DOM-free on
 * purpose: it is loaded here with `node:vm` and asserted on with no browser.
 * Everything that decides what the page *says* lives there.
 */
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../web/index.html'), 'utf8');
const helpers = source.split('// BEGIN fixture-tested state helpers')[1]
  .split('// END fixture-tested state helpers')[0];

const EXPORTS = ['scanCurrent', 'scanRunState', 'transportFresh', 'protectionLabel', 'parseFunnel', 'lastFunnel',
  'ledgerRows', 'pipeline', 'edgeCounts', 'edgeStates', 'computeDrawdown', 'drawdownAxis',
  'nodeTone', 'bonferroniMirror',
  'sessionState', 'derive', 'fmtDur', 'fmtTok', 'todayStats', 'num2', 'signed', 'backoffMs',
  'money', 'num0', 'pct', 'supervisorLine',
  'heatFrac', 'heatRgb', 'HEAT_METRICS', 'esc', 'jevComparison', 'chainRoles', 'historyCells',
  'deskGraph', 'inspectorFields', 'deskAdapters'];

function load() {
  return vm.runInNewContext(helpers + '\n({' + EXPORTS.join(',') + '})', {});
}
const h = load();

/* ---- structural ------------------------------------------------------ */

test('every embedded inline script parses', () => {
  let n = 0;
  for (const match of source.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)) {
    if (!match[1].trim()) continue;
    new vm.Script(match[1]);
    n += 1;
  }
  assert.ok(n >= 1, 'the app script is embedded');
});

test('no CDN and no build step crept back in', () => {
  assert.doesNotMatch(source, /https?:\/\/[^"']*\.(js|css)/);
  assert.match(source, /\/vendor\/react\.production\.min\.js/);
  assert.match(source, /\/vendor\/echarts\.min\.js/);
});

test('every route in the table is reachable by hash, and every route has an icon', () => {
  // Derived from the source, not typed: the previous version of this test
  // hardcoded six routes and its new name promised a guarantee it never checked,
  // so the seventh route shipped with an empty <svg> and the suite stayed green.
  const routes = [...source.match(/const ROUTES = \[([\s\S]*?)\n\];/)[1].matchAll(/\["(\w+)",\s*"([^"]+)",\s*"(\d)"\]/g)]
    .map((m) => ({key: m[1], label: m[2], keycap: m[3]}));
  assert.ok(routes.length >= 7, 'the table parsed: ' + routes.length);
  const icons = [...source.match(/const ICONS = \{([\s\S]*?)\n\};/)[1].matchAll(/(\w+):/g)].map((m) => m[1]);
  for (const r of routes) {
    assert.ok(icons.includes(r.key), 'route "' + r.key + '" has an icon');
    assert.match(source, new RegExp('route === "' + r.key + '"'), 'route "' + r.key + '" renders');
  }
  assert.equal(new Set(routes.map((r) => r.keycap)).size, routes.length, 'every route has its own key');
});


/* ---- transport & honesty -------------------------------------------- */

test('reconnect backoff grows then caps', () => {
  assert.equal(h.backoffMs(1), 500);
  assert.equal(h.backoffMs(2), 1000);
  assert.equal(h.backoffMs(3), 2000);
  assert.equal(h.backoffMs(4), 4000);
  assert.equal(h.backoffMs(5), 5000);
  assert.equal(h.backoffMs(99), 5000);
  assert.equal(h.backoffMs(0), 500);
});

test('an open connection becomes stale without another message', () => {
  // The server resends every 4 s; the threshold sits at 8 s, so one late beat
  // does not look like a dead feed.
  assert.equal(h.transportFresh(null, 10000), false);
  assert.equal(h.transportFresh(1000, 9000), true);   // age 8000
  assert.equal(h.transportFresh(1000, 9001), false);  // age 8001
  assert.ok(8000 > 4000, 'the threshold must exceed the server resend interval');
});

test('dry run, applied, refusing and stale observations have distinct labels', () => {
  const data = {engine: {ok: true, applied: false, positions: [{symbol: 'FIXTURE'}]}};
  assert.match(h.protectionLabel(data, 1, true), /dry run/);
  data.engine.applied = true;
  assert.match(h.protectionLabel(data, 1, true), /apply enabled/);
  assert.match(h.protectionLabel(data, 31, true), /stale/);
  assert.match(h.protectionLabel(data, 1, false), /transport stale/);
  data.engine.ok = false;
  assert.match(h.protectionLabel(data, 1, true), /refusing/);
  assert.match(h.protectionLabel(null, null, true), /unknown/);
});

test('the supervisor line never reads an unknown book as flat', () => {
  assert.equal(h.supervisorLine(null), 'unknown');
  assert.equal(h.supervisorLine({positions: null}), 'positions unknown');
  assert.equal(h.supervisorLine({positions: []}), '0 open');
  assert.equal(h.supervisorLine({positions: [{}, {}]}), '2 open');
});

test('the formatters keep null apart from zero', () => {
  // money and num0 go through toLocaleString, so the separators and decimal
  // mark are the machine's locale: assert structure, never one locale's text.
  assert.equal(h.money(null), '—');
  assert.match(h.money(0, 'EUR'), /^0[.,]00 EUR$/);
  assert.match(h.money(1234.5, 'EUR'), /^1.234[.,]50 EUR$/);
  assert.equal(h.num0(null), '—');
  assert.equal(h.num0(0), '0');
  assert.match(h.num0(12345), /^12.?345$/);
  // pct uses toFixed, which is locale-independent.
  assert.equal(h.pct(null), '—');
  assert.equal(h.pct(0.1234), '12.3%');
  assert.equal(h.pct(0.1234, 0), '12%');
});

test('a fresh engine doc without ok or positions is unknown, never flat', () => {
  assert.match(h.protectionLabel({engine: {positions: null}}, 1, true), /unknown/);
  assert.match(h.protectionLabel({engine: {ok: null, positions: null}}, 1, true), /unknown/);
  assert.equal(h.protectionLabel({engine: {ok: true, applied: false, positions: []}}, 1, true),
               'confirmed flat');
});

test('a candidate is only "current" when the artifacts say so', () => {
  assert.equal(h.scanCurrent({scan: {current: true}}), true);
  assert.equal(h.scanCurrent({scan: {current: false}}), false);
  assert.equal(h.scanCurrent({tier3: {survivors: ['FIXTURE']}}), false);
  assert.equal(h.scanCurrent(null), false);
});

test('a zero exit with no ledger row is a no-op, not a completed scan', () => {
  assert.equal(h.scanRunState(null), null);
  assert.equal(h.scanRunState({running: true}), 'running');
  assert.equal(h.scanRunState({exit: 0, outcome: 'completed'}), 'completed');
  assert.equal(h.scanRunState({exit: 0, outcome: 'noop'}), 'noop');
  assert.equal(h.scanRunState({exit: 0}), 'completed');
  assert.equal(h.scanRunState({exit: 2, outcome: 'failed'}), 'failed');
  assert.equal(h.scanRunState({exit: null}), 'failed');
});

/* ---- ledger ---------------------------------------------------------- */

const SD = '2026-11-10T10:29:41Z | universe=120 tested=119 strategies=2 total_tests=238 triggering=15 deduped=1 shortlist=4 passed_both=0 trials=238 cumulative=11080 scan_id=3844a179 permutations=1000 | STAND_DOWN sig=f9459ce5';
const WIN = '2026-11-01T05:00:00Z | universe=50 tested=47 total_tests=47 triggering=2 deduped=0 shortlist=2 passed_both=1 trials=47 cumulative=2252 scan_id=abc permutations=1000 | WINNER:ETHAUD/rsi,NZDUSD/rsi sig=deadbeef';
const FAIL = '2026-11-09T21:28:53Z | universe=0 tested=0 total_tests=0 | FAILED preflight sig=aa';
const UNSIGNED = '2026-11-01T06:00:00Z | universe=50 tested=47 total_tests=47 | STAND_DOWN';

test('the ledger parser reads every shape the engine writes', () => {
  const sd = h.parseFunnel(SD);
  assert.equal(sd.verdict, 'STAND_DOWN');
  assert.equal(sd.total_tests, 238);
  assert.equal(sd.cumulative, 11080);
  assert.equal(sd.signed, true);

  const w = h.parseFunnel(WIN);
  assert.equal(w.verdict, 'WINNER');
  assert.deepEqual(Array.from(w.winners), ['ETHAUD/rsi', 'NZDUSD/rsi']);

  const f = h.parseFunnel(FAIL);
  assert.equal(f.verdict, 'FAILED');
  assert.equal(f.detail, 'preflight');

  assert.equal(h.parseFunnel(UNSIGNED).signed, false);
  assert.equal(h.parseFunnel(''), null);
  assert.equal(h.parseFunnel('not a line'), null);
});

test('rows come from the Rust ledger when present, newest first', () => {
  const rows = [{ts: '2026-11-10T10:00:00Z', verdict: 'STAND_DOWN', total_tests: 238}];
  assert.deepEqual(JSON.parse(JSON.stringify(h.ledgerRows({ledger: {rows}}))), rows);
});

test('the old funnel tail is still a working fallback', () => {
  const rows = h.ledgerRows({funnel: [SD, WIN]});
  assert.equal(rows[0].verdict, 'WINNER', 'newest line first');
  assert.equal(rows[1].verdict, 'STAND_DOWN');
});

/* ---- pipeline & edges ------------------------------------------------ */

test('pipeline counts come from the artifacts, and absence stays absent', () => {
  const none = h.pipeline({});
  assert.equal(none.tested, null);
  assert.equal(none.tests, null);
  assert.equal(none.stoodDown, null);

  const d = {
    universe: {present: true, count: 120},
    tier2: {symbols_in: 120, symbols_tested: 119, total_tests: 238, triggering: 15, deduped: [1, 2], corr_max: 0.66},
    tier3: {results: [{}, {}, {}], passed_both_gates: [], trials_cumulative: 11080, z_crit_corrected: 4.56, stood_down: true},
  };
  const x = h.pipeline(d);
  assert.equal(x.in, 120);
  assert.equal(x.tests, 238);
  assert.equal(x.deduped, 2);
  assert.equal(x.shortlist, 3);
  assert.equal(x.passed, 0);
  assert.equal(x.stoodDown, true);
});

test('an edge with no count carries no label — never a fabricated zero', () => {
  const stale = h.edgeCounts(h.pipeline({}), {scan: {current: false}});
  assert.equal(stale['tier1>tier2'], null);
  assert.equal(stale['tier3>verdict'], null);
  assert.equal(stale['scheduler>preflight'], '15 min');
});

test('a real stand-down shows zero passed and says stand down', () => {
  const data = {
    scan: {current: true},
    tier2: {symbols_tested: 119, total_tests: 238, triggering: 15},
    tier3: {results: [{}], passed_both_gates: [], stood_down: true},
  };
  const c = h.edgeCounts(h.pipeline(data), data);
  assert.equal(c['tier1>tier2'], '119 in');
  assert.equal(c['tier2>dedupe'], '15 fired');
  assert.equal(c['tier3>verdict'], '0 passed');
  assert.equal(c['verdict>consent'], 'stand down');
});

test('the running stage lights exactly its own edge, and a zero-pass scan blocks the verdict edge', () => {
  const data = {
    scan: {current: true},
    tier2: {symbols_tested: 119, total_tests: 238, triggering: 15},
    tier3: {results: [{}], passed_both_gates: [], stood_down: true},
  };
  const s = h.edgeStates({status: 'running', stage: 'tier2'}, data);
  assert.equal(s.running, true);
  assert.equal(s.hot['tier1>tier2'], true);
  assert.equal(s.hot['dedupe>tier3'], undefined);
  assert.equal(s.blocked['tier3>verdict'], true);
});

test('a finished scan lights nothing', () => {
  const s = h.edgeStates({status: 'done', stage: 'verdict'}, {scan: {current: true}});
  assert.equal(Object.keys(s.hot).length, 0);
});

/* ---- numbers --------------------------------------------------------- */

test('drawdown is measured from the running peak', () => {
  const dd = h.computeDrawdown([[1, 100], [2, 120], [3, 90], [4, 130]]);
  assert.equal(dd[0][1], 0);
  assert.equal(dd[1][1], 0);
  assert.ok(Math.abs(dd[2][1] - (-25)) < 1e-9);
  assert.equal(dd[3][1], 0);
  assert.equal(h.computeDrawdown([]).length, 0);
});

test('a flat drawdown series yields no axis marks', () => {
  // Equity at its peak: every drawdown is 0, so a degenerate min=0/max=0 axis
  // printed the same tick six times. No range means no axis.
  assert.equal(h.drawdownAxis([[1, 0], [2, 0], [3, 0]]), null);
  assert.equal(h.drawdownAxis([]), null);
  assert.equal(h.drawdownAxis(null), null);
  const axis = h.drawdownAxis([[1, 0], [2, -3], [3, -1]]);
  assert.ok(axis && axis.max === 0 && axis.min < 0, 'a real drawdown keeps its axis');
});

test('an unknown node is neutral, never the red FAILED tone', () => {
  // A node the page could not measure is unknown; only a measured refusal is bad.
  assert.equal(h.nodeTone(false, false), 'unknown');
  assert.notEqual(h.nodeTone(false, false), 'bad');
  assert.equal(h.nodeTone(true, true), 'bad');
  assert.equal(h.nodeTone(true, false), '');
});

test('the Bonferroni mirror matches the engine table', () => {
  assert.equal(h.bonferroniMirror(1), 1.96);
  // Values from README's own table, so the mirror is checked against the engine.
  const pairs = [[150, 3.59], [1791, 4.19], [5388, 4.43], [9081, 4.54], [40388, 4.85]];
  for (const [n, expect] of pairs) {
    const got = h.bonferroniMirror(n);
    assert.ok(Math.abs(got - expect) <= 0.06, `n=${n} got ${got}, expected ~${expect}`);
  }
  // Monotonic, and never weaker than the naive threshold.
  assert.ok(h.bonferroniMirror(40000) > h.bonferroniMirror(9000));
  assert.ok(h.bonferroniMirror(10) > 1.96);
  assert.equal(h.bonferroniMirror(0), null);
});

test('the session matrix matches run_funnel', () => {
  assert.deepEqual(Array.from(h.sessionState(6).families), ['donchian']);
  assert.deepEqual(Array.from(h.sessionState(9).families), ['donchian', 'bollinger']);
  assert.deepEqual(Array.from(h.sessionState(14).families), ['donchian', 'rsi', 'bollinger']);
  assert.equal(h.sessionState(20).open, false);
  assert.ok(h.sessionState(20).next > 0);
});

test('one duration spelling', () => {
  // Tokens are a glance, not a ledger: the formatter must never invent a figure
  // for a role that was never called, and must not round 999 up to a "k".
  assert.equal(h.fmtTok(842), '842');
  assert.equal(h.fmtTok(18432), '18.4k');
  assert.equal(h.fmtTok(18078), '18.1k');
  assert.equal(h.fmtTok(120000), '120k');
  assert.equal(h.fmtTok(1240000), '1.2M');
  assert.equal(h.fmtTok(1250000), '1.3M');  // rounds, like every other figure
  assert.equal(h.fmtTok(null), '—');
  assert.equal(h.fmtTok(undefined), '—');
  assert.equal(h.fmtTok('978'), '978');
  assert.equal(h.fmtDur(45), '45s');
  assert.equal(h.fmtDur(60), '1m');
  assert.equal(h.fmtDur(92), '1m 32s');
  assert.equal(h.fmtDur(120), '2m');
  assert.equal(h.fmtDur(3600), '1h');
  assert.equal(h.fmtDur(5400), '1h 30m');
  assert.equal(h.fmtDur(90000), '1d 1h');
  assert.equal(h.fmtDur(null), '—');
});

/* ---- derive ---------------------------------------------------------- */

test('derive keeps the hero honest across the three states', () => {
  const none = h.derive(null, false, 0);
  assert.equal(none.verdict, null);
  assert.equal(none.protection, 'no engine state — positions unknown');

  const down = h.derive({scan: {current: true}, tier3: {stood_down: true, trials_cumulative: 11080,
    z_crit_corrected: 4.56, survivors: []}, engine: {ok: true, positions: []}, engine_age_s: 1, ts: 1762700000}, true, 0);
  assert.equal(down.verdict, 'STAND_DOWN');
  assert.equal(down.stoodDown, true);

  const up = h.derive({scan: {current: true}, tier3: {stood_down: false, survivors: [{symbol: 'EURUSD'}],
    trials_cumulative: 9000, z_crit_corrected: 4.5}, engine: {ok: true, positions: []}, engine_age_s: 1}, true, 0);
  assert.equal(up.verdict, 'PROPOSAL');
  assert.deepEqual(up.survivors, ['EURUSD']);
});

test('historical is a fact about the artifacts, not a guess', () => {
  const stale = h.derive({scan: {current: false}, tier3: {stood_down: true}}, true, 0);
  assert.equal(stale.historical, true);
  assert.equal(stale.verdict, null, 'a stale artifact is never shown as the verdict');
});

/* ---- the second opinion --------------------------------------------- */

test('the jury and jev are compared only when both answered', () => {
  const notes = (verdict, choice) => ({
    roles: {jury: {status: 'ok', verdict}},
    jev: {status: 'ok', answers: {attention: {choice}}},
  });
  // both present and agreeing; propose and "show" name the same outcome
  const same = h.jevComparison(notes('propose', 'show'));
  assert.equal(same.verdict, 'propose');
  assert.equal(same.choice, 'show');
  assert.equal(same.agree, true);
  assert.equal(h.jevComparison(notes('stand_down', 'stand_down')).agree, true);
  // both present and disagreeing
  assert.equal(h.jevComparison(notes('stand_down', 'escalate')).agree, false);
  assert.equal(h.jevComparison(notes('propose', 'stand_down')).agree, false);
  // jev disabled: no answers, so no comparison
  assert.equal(h.jevComparison({roles: {jury: {status: 'ok', verdict: 'stand_down'}}, jev: {status: 'disabled'}}), null);
  // jury absent: nothing to compare against
  assert.equal(h.jevComparison({jev: {status: 'ok', answers: {attention: {choice: 'show'}}}}), null);
  assert.equal(h.jevComparison(null), null);
  // both model names travel with the comparison, so the row can name its sides
  const named = h.jevComparison({model: 'deepseek-flash', roles: {jury: {status: 'ok', verdict: 'stand_down'}},
    jev: {status: 'ok', model: 'typesafe/jev-1.14', answers: {attention: {choice: 'stand_down'}}}});
  assert.equal(named.juryModel, 'deepseek-flash');
  assert.equal(named.jevModel, 'typesafe/jev-1.14');
});

test('a notes object carrying jev does not add a fifth role to the chain', () => {
  const chain = h.chainRoles({scout: {status: 'ok'}, skeptic: {status: 'ok'}, chief: {status: 'ok'},
    jury: {status: 'ok'}, jev: {status: 'ok'}});
  assert.deepEqual(Array.from(chain, ([key]) => key), ['scout', 'skeptic', 'chief', 'jury']);
  assert.deepEqual(Array.from(chain, ([, label]) => label), ['scout', 'skeptic', 'chief', 'jury']);
});

test('the history row shows jev, and an older run without it shows absent', () => {
  const old = h.historyCells({roles: {scout: {headline: '2 items'}, skeptic: {headline: 'noise'},
    chief: {headline: 'stand down'}, jury: {headline: 'stand_down'}}});
  assert.deepEqual(Array.from(old, (c) => c.role), ['scout', 'skeptic', 'chief', 'jury', 'jev']);
  assert.equal(old[4].headline, '—');            // absent, not "no candidate", not zero
  const newer = h.historyCells({roles: {jury: {headline: 'stand_down'},
    jev: {headline: 'stand_down (p 0.99) · grounded: supported'}}});
  assert.equal(newer[4].headline, 'stand_down (p 0.99) · grounded: supported');
  assert.equal(h.historyCells(null).length, 5);
});

/* ---- the Observatory views ------------------------------------------ */

const NOTES = {
  generated_utc: '2026-11-15T10:00:00Z', model: 'deepseek-chat', model_returned: 'deepseek-flash', status: 'ok',
  roles: {
    scout: {status: 'ok', items: [{headline: 'a', symbols: ['EURUSD']}, {headline: 'b', symbols: []}]},
    skeptic: {status: 'no candidate', headline: 'no candidate'},
    chief: {status: 'ok', summary: 'stood down, nothing triggered'},
    jury: {status: 'ok', verdict: 'stand_down', why: 'nothing cleared the bar'},
  },
  jev: {status: 'ok', model: 'typesafe/jev-1.14', answers: {
    attention: {choice: 'stand_down', probabilities: {stand_down: 0.91, show: 0.05, escalate: 0.04}, confidence: 0.8},
    grounded: {choice: 'supported'},
  }},
  role_metadata: {
    scout: {model: 'deepseek-flash', usage: {prompt_tokens: 18432, completion_tokens: 801}},
    skeptic: {model: 'deepseek-flash', usage: {prompt_tokens: 900, completion_tokens: 120}},
    chief: {model: 'deepseek-flash', usage: {prompt_tokens: 2200, completion_tokens: 300}},
    jury: {model: 'deepseek-flash', usage: {prompt_tokens: 2650, completion_tokens: 229}},
  },
};

test('the mesh is the fixed five-role topology; absent roles render absent, never invented', () => {
  const g = h.deskGraph(NOTES);
  assert.deepEqual(Array.from(g.nodes, (n) => n.id), ['scout', 'skeptic', 'chief', 'jury', 'jev']);
  assert.deepEqual(Array.from(g.edges, (e) => e.join('>')).join(','),
    'scout>skeptic,skeptic>chief,chief>jury,jury>jev');
  assert.equal(g.nodes[0].headline, '2 items, 1 mapped');       // mirrors desk_store.headline
  assert.equal(g.nodes[1].headline, 'no candidate');
  assert.equal(g.nodes[4].headline, 'stand_down (p 0.91) · grounded: supported');
  assert.equal(g.nodes[4].provider, 'jev', 'jev is a model node, not a fifth chain link');
  assert.equal(g.nodes[4].kind, 'model');
  // A missing agent is an absent node — same mesh size, no invented facts, and
  // no edge claims a conversation that never happened. (Contract change
  // 2026-12-10: the mesh used to shrink per present role, which shifted the
  // whole page whenever late fields landed — desk CLS 0.45.)
  const noJev = h.deskGraph({...NOTES, jev: undefined});
  assert.deepEqual(Array.from(noJev.nodes, (n) => n.id), ['scout', 'skeptic', 'chief', 'jury', 'jev']);
  assert.equal(noJev.nodes[4].absent, true, 'a missing agent is an absent node');
  assert.equal(noJev.nodes[4].headline, null, 'an absent node invents no headline');
  assert.equal(noJev.nodes[4].status, null, 'an absent node invents no status');
  assert.equal(noJev.edges.some(([a, b]) => a === 'jury' && b === 'jev'), false);
  const partial = h.deskGraph({roles: {jury: {status: 'ok', verdict: 'stand_down'}}});
  assert.deepEqual(Array.from(partial.nodes, (n) => n.absent), [true, true, true, false, true]);
  assert.equal(partial.edges.length, 0, 'no edge touches an absent role');
  const none = h.deskGraph(null);
  assert.deepEqual(Array.from(none.nodes, (n) => n.absent), [true, true, true, true, true]);
  assert.equal(none.edges.length, 0);
});

test('the inspector reads one node and invents nothing', () => {
  const g = h.deskGraph(NOTES);
  const rows = h.inspectorFields(g.nodes[0]);
  const get = (k) => (rows.find(([key]) => key === k) || [])[1];
  assert.equal(get('status'), 'ok');
  assert.equal(get('model'), 'deepseek-flash');
  assert.equal(get('tokens in'), '18.4k');
  assert.equal(get('tokens out'), '801');
  // a node the notes carry without a headline keeps it absent - no "—" invented in
  // the mapper, no zero, no plausible-sounding sentence
  const bare = h.inspectorFields({label: 'skeptic', status: 'no key'});
  assert.equal(bare.find(([k]) => k === 'headline')[1], null);
  assert.equal(bare.find(([k]) => k === 'tokens in')[1], null);
  assert.equal(bare.find(([k]) => k === 'verdict')[1], null);
  // the jev node's typed answer is the headline the stored history shows
  assert.equal(h.inspectorFields(g.nodes[4]).find(([k]) => k === 'headline')[1],
    'stand_down (p 0.91) · grounded: supported');
});

test('the adapters name the model each provider served, and absence is no card', () => {
  const cards = h.deskAdapters(NOTES);
  assert.deepEqual(Array.from(cards, (c) => c.id), ['deepseek', 'jev']);
  assert.equal(cards[0].model, 'deepseek-flash');      // model_returned
  assert.equal(cards[1].model, 'typesafe/jev-1.14');   // jev.model
  assert.equal(cards[0].roles.length, 4);
  assert.equal(cards[0].roles[0].tokens.in, 18432, 'per-role token cost travels');
  // a provider the notes do not carry is an absent card, never a card of zeros
  const noJev = h.deskAdapters({roles: {scout: {status: 'ok'}}});
  assert.deepEqual(Array.from(noJev, (c) => c.id), ['deepseek']);
  assert.equal(noJev[0].model, null, 'no model_returned -> absent, not a guess');
  assert.equal(noJev[0].roles[0].tokens, null, 'unrecorded usage stays null, not 0');
  assert.equal(h.deskAdapters(null).length, 0);
});

/* ---- the heatmap ramp ------------------------------------------------ */

test('the ramp is one scale for every metric', () => {
  assert.deepEqual(Object.keys(h.HEAT_METRICS).sort(),
    ['bar_age_min', 'h1_days', 'mean_tick_volume', 'spread_pct_atr']);
  // worse = high: the largest value is the worst colour
  assert.equal(h.heatFrac(0, 0, 10, 'high'), 0);
  assert.equal(h.heatFrac(10, 0, 10, 'high'), 1);
  // worse = low: it inverts, because a thin history is the risk
  assert.equal(h.heatFrac(0, 0, 10, 'low'), 1);
  assert.equal(h.heatFrac(10, 0, 10, 'low'), 0);
  // clamped, and a flat scale is not a division
  assert.equal(h.heatFrac(20, 0, 10, 'high'), 1);
  assert.equal(h.heatFrac(0, 5, 5, 'high'), null);
});

test('a symbol without a measurement is grey, not green', () => {
  assert.equal(h.heatFrac(null, 0, 10, 'high'), null);
  assert.equal(h.heatFrac('nope', 0, 10, 'high'), null);
  assert.match(h.heatRgb(null), /139,155,171/);
  assert.notEqual(h.heatRgb(null), h.heatRgb(0));
});

test('the ramp never repeats a colour', () => {
  assert.equal(new Set([0, 0.25, 0.5, 0.75, 1].map(h.heatRgb)).size, 5);
});

test('the cost ramp is sequential and never borrows green or red', () => {
  // Green and red mean direction on this page. A cost ramp in the same hues would
  // make "short and expensive" and "short and cheap" the same tile.
  const [cheap, mid, dear] = [h.heatRgb(0), h.heatRgb(0.5), h.heatRgb(1)];
  const rgb = (s) => s.match(/\d+/g).map(Number);
  assert.deepEqual(rgb(cheap), [13, 44, 54]);
  assert.deepEqual(rgb(dear), [255, 180, 84]);
  assert.ok(rgb(dear)[0] > rgb(mid)[0] && rgb(mid)[0] > rgb(cheap)[0], 'red channel rises');
  for (const c of [cheap, mid, dear]) {
    const [r, g, b] = rgb(c);
    assert.ok(!(g > 180 && r < 90 && b < 180 && g > r + 80), 'no green stop: ' + c);
    assert.ok(!(r > 200 && g < 90), 'no red stop: ' + c);
  }
});

/* ---- contracts the page states --------------------------------------- */

test('esc defuses the payloads that reach innerHTML', () => {
  // The heatmap tooltip is the one place the UI builds HTML by hand. This is the
  // line the XSS defence rests on, so it sits in the fixture-tested block.
  assert.equal(h.esc("<script>alert(1)</script>"), "&lt;script&gt;alert(1)&lt;/script&gt;");
  assert.equal(h.esc('a & b'), 'a &amp; b');
  assert.equal(h.esc('"quoted"'), '&quot;quoted&quot;');
  assert.equal(h.esc("it's"), 'it&#39;s');
  assert.equal(h.esc(null), '');
  assert.equal(h.esc(undefined), '');
  const payload = "<img src=x onerror=\"fetch('/api/scan',{method:'POST'})\">";
  assert.equal(h.esc(payload),
    "&lt;img src=x onerror=&quot;fetch(&#39;/api/scan&#39;,{method:&#39;POST&#39;})&quot;&gt;");
});

test('one severity vocabulary, and it is documented', () => {
  // The server said "bad" for a desk failure and the client - which knows error,
  // warn and info - painted it cyan INFO. Both sides passed their own tests.
  const api = fs.readFileSync(path.join(__dirname, '../API.md'), 'utf8');
  assert.match(api, /severity.*\b(error|warn|info)\b/i, 'API.md defines the enum');
  for (const tone of ['error', 'warn', 'info']) {
    assert.match(source + api, new RegExp(tone), 'the vocabulary names ' + tone);
  }
  assert.doesNotMatch(source, /severity === "bad"/, 'no client branch speaks "bad"');
});

test('API.md states the numbers the code implements', () => {
  // API.md drifted inside the very commit that built the README's number gate:
  // 5 s where the code said 8, a POST failure column missing the 409 the same
  // commit added, and a resolution order omitting the .venv that was the fix.
  const api = fs.readFileSync(path.join(__dirname, '../API.md'), 'utf8');
  const main = fs.readFileSync(path.join(__dirname, '../src/main.rs'), 'utf8');
  // the client's threshold and the server's resend must match the doc
  assert.match(h_source(), /<= 8000/, 'the client threshold is 8 s');
  assert.match(api, /eight seconds/i, 'the doc says eight seconds');
  assert.match(main, /is_multiple_of\(4\)/, 'the server resends every 4 s');
  assert.match(api, /every 4 s/, 'the doc says 4 s');
  // the failure column names every status the handler can return
  for (const code of ['202', '409', '429', '503', '500']) {
    assert.match(api, new RegExp(code), 'API.md documents ' + code);
  }
  assert.match(api, /\.venv/, 'API.md documents the venv-first resolution');
  assert.match(main, /\.venv/, 'the code resolves the venv');
});

function h_source() {
  return fs.readFileSync(path.join(__dirname, '../web/index.html'), 'utf8');
}

test('the page is valid JavaScript before anything else is true', () => {
  // A blank screen with 109 KB of HTML behind it: one escaped backtick in a
  // template literal. Every other test loads a fragment with new Function, which
  // cannot see a syntax error outside the fragment it happens to read.
  const vm = require('node:vm');
  const html = fs.readFileSync(path.join(__dirname, '../web/index.html'), 'utf8');
  const blocks = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  assert.ok(blocks.length >= 1, 'the app script is inline');
  for (const [i, js] of blocks.entries()) {
    assert.doesNotThrow(() => new vm.Script(js, {filename: 'index.inline.' + i + '.js'}),
      'inline script ' + i + ' parses');
  }
});

test('the stylesheet uses the scale it defines', () => {
  // Four half-steps (9.5 / 10.5 / 11.5 / 12.5) were doing the work of two, and
  // seven hexes duplicated three semantic colours. Both creep back one rule at a
  // time, so the rule is mechanical: a size is a token or it is not.
  const html = fs.readFileSync(path.join(__dirname, '../web/index.html'), 'utf8');
  const css = html.slice(html.indexOf('<style>'), html.indexOf('</style>'));
  const literals = [...css.matchAll(/font-size:\s*([0-9.]+px)/g)].map((m) => m[1])
    .concat([...html.matchAll(/fontSize:\s*"([0-9.]+)px"/g)].map((m) => m[1]));
  assert.deepEqual(literals, [], 'every font-size is a var(--tN) token');
  // Each may appear once - in its own definition - and nowhere else. A rule that
  // hard-codes #155a44 is how three semantic colours become seven brand colours.
  const raw = [...css.matchAll(/(--[a-z-]+):(#[0-9a-f]{6})/g)]
    .filter((m) => ["#c8ffe8", "#ffd9dd", "#ffe6c2", "#155a44", "#5c2026", "#5a4218"].includes(m[2]));
  assert.equal(raw.length, 6, 'the six semantic colours are declared once each');
  const quoted = raw.filter((m) => !/^--(neon|red|amber)-(ink|line)$/.test(m[1]));
  assert.deepEqual(quoted, [], 'they are named for what they mean');
  const steps = [...css.matchAll(/--t(\d):([0-9]+)px/g)].map((m) => Number(m[2]));
  assert.ok(steps.length >= 6, 'the scale has at least six steps');
  const sorted = [...steps].sort((a, b) => a - b);
  assert.deepEqual(steps, sorted, 'the scale ascends in order');
});

test('the eight routes are the eight the shell renders, and old links still land', () => {
  const html = fs.readFileSync(path.join(__dirname, '../web/index.html'), 'utf8');
  const routes = [...html.matchAll(/\["(\w+)", "([^"]+)", "(\d)"\]/g)].map((m) => ({k: m[1], n: m[2], key: m[3]}));
  assert.equal(routes.length, 8, 'eight routes, not seven');
  assert.deepEqual(routes.map((r) => r.key), ['1','2','3','4','5','6','7','8'], 'keys ascend without a gap');
  for (const r of routes) {
    assert.ok(html.includes('route === "' + r.k + '"'), r.k + ' has a render branch');
  }
  // A bookmark from before the rename is not a 404.
  const legacy = ['flow', 'overview', 'performance', 'heatmap'];
  assert.ok(/const LEGACY = \{[^}]*flow: "pipeline"/.test(html), 'the old names map to new ones');
  for (const old of legacy) assert.ok(html.includes(old + ': "'), old + ' redirects');
});

test('a page renders before the first snapshot arrives', () => {
  // Direct navigation to #/trials threw "Cannot read properties of null
  // (reading 'research')" while the snapshot was still in flight: the page
  // dereferenced data.research before data existed. A route must render its
  // frame with data=null; only individual fields may wait for it.
  const html = fs.readFileSync(path.join(__dirname, '../web/index.html'), 'utf8');
  const start = html.indexOf('function Trials(');
  assert.ok(start > 0, 'Trials is defined');
  const end = html.indexOf('function Ops(', start);
  const body = html.slice(start, end === -1 ? html.length : end);
  const bare = body.split('\n')
    .filter((l) => /\bdata\.[a-z]/.test(l) && !/data\s*&&/.test(l))
    .map((l) => l.trim());
  assert.deepEqual(bare, [], 'every snapshot read in Trials is guarded by data &&');
});

test('view state survives a reload via the URL hash', () => {
  // #/trials?verdict=WINNER&page=1 used to route to "command", because the
  // parser matched the whole hash against the route table. The query is view
  // state: the router must strip it, and the pages that own state must sync it.
  const html = fs.readFileSync(path.join(__dirname, '../web/index.html'), 'utf8');
  assert.ok(html.includes('.split("?")[0]'), 'the route parser separates the query');
  assert.ok(html.includes('function setViewParams('), 'a URL writer exists');
  assert.ok(html.includes('setViewParams("trials"'), 'trials syncs its filters');
  assert.ok(html.includes('setViewParams("desk"'), 'desk syncs tab and selection');
  assert.ok(html.includes('o.aria = {enabled: true'), 'charts carry a text alternative');
});
