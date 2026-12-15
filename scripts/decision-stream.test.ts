import assert from "node:assert/strict";
import { test } from "node:test";
import { readDecision, streamDecision, streamType, type Progress } from "../src/lib/decision-stream.ts";

test("decision stream delivers progress before the final verdict and invokes one runner", async () => {
  let release!: () => void;
  const ready = new Promise<void>(resolve => { release = resolve; });
  let runs = 0;
  const events: Progress[] = [];
  const response = streamDecision(async notify => {
    runs++;
    notify("risk", "running");
    await ready;
    notify("risk", "finished");
    notify("jev", "skipped");
    return Response.json({ ticker: "SPY", decision: "NO_TRADE", gates: [], deepseek: {}, jev: {} });
  });
  const d = await readDecision(response, "SPY", event => { events.push(event); release(); });
  assert.equal(d.decision, "NO_TRADE");
  assert.equal(runs, 1);
  assert.deepEqual(events.map(e => e.state), ["running", "finished", "skipped"]);
  assert.ok(events[1].ms != null && events[1].ms >= 0);
  assert.equal(events[2].ms, null);
});

test("truncated, mismatched and failed streams cannot supply a decision or leak exceptions", async () => {
  const read = (response: Response) => readDecision(response, "SPY", () => {});
  await assert.rejects(read(new Response("", { headers: { "Content-Type": streamType } })), /interrupted/);
  await assert.rejects(read(streamDecision(async () => Response.json({
    ticker: "AAPL", decision: "BUY", gates: [], deepseek: {}, jev: {},
  }))), /Invalid decision/);
  const response = streamDecision(async () => { throw new Error("private provider details"); });
  assert.doesNotMatch(await response.text(), /private provider details/);
});
