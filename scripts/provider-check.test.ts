import { test } from "node:test";
import assert from "node:assert/strict";
import { providerCheck } from "../src/lib/provider-check.ts";

test("provider diagnostics stream validated results independently, without model text or decisions", async () => {
  let calls = 0;
  let finish!: () => void;
  const waiting = new Promise<void>(resolve => { finish = resolve; });
  const reader = providerCheck(async (sample, options) => {
    calls++;
    assert.equal((sample as {ticker:string}).ticker, "TEST");
    assert.equal(options?.authorizeRetry?.({provider:"deepseek",attempt:2}), false);
    await waiting;
    return { verdict: "HOLD", reason: "secret", usage: { total_tokens: 123 } };
  }, async () => { calls++; return { verdict: "run", p: 0.3 }; }).pipeThrough(new TextDecoderStream()).getReader();
  const first = JSON.parse((await reader.read()).value!);
  assert.equal(first.name, "Jev");
  assert.equal(first.state, "Validated");
  assert.equal(first.p, undefined);
  finish();
  const second = (await reader.read()).value!;
  assert.equal(JSON.parse(second).tokens, 123);
  assert.doesNotMatch(second, /secret|HOLD/);
  assert.equal(calls, 2);
  assert.equal((await reader.read()).done, true);
});

test("rejected, skipped and interrupted calls fail closed", async () => {
  const data = await new Response(providerCheck(async () => ({ verdict: "error", usage: { attempts: 0 } }),
    async () => { throw Error("secret"); })).text();
  assert.match(data, /Skipped/);
  assert.match(data, /Connection failed/);
  assert.doesNotMatch(data, /Validated|secret/);
  const close = async () => ({ verdict: "error" });
  await providerCheck(close, close).cancel();
});
