// Sprint 6 research application (2026-12-14 twice-daily run):
// Next.js 16.5 security line, DeepSeek 1214 cohort split, no tool-use.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DEEPSEEK_COHORT, DEEPSEEK_MODEL, DEEPSEEK_PROMPT_VERSION, deepseekVerdict, jevVerdict } from "../src/lib/ai.ts";

test("research: Next.js pinned on 16.5.x security line (exact, no range)", () => {
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.match(pkg.dependencies.next, /^16\.5\.\d+$/);
  assert.equal(pkg.devDependencies["eslint-config-next"], pkg.dependencies.next);
});

test("research: DeepSeek cohort split recorded, alias documented", () => {
  assert.equal(DEEPSEEK_MODEL, "deepseek-flash"); // deepseek-chat retired 2026-07-24
  assert.match(DEEPSEEK_COHORT, /1214/);
  assert.match(DEEPSEEK_PROMPT_VERSION, /^deepseek-prompt-(v7-public-1214-cohort|v7-citations)$/);
});

test("research: no tool/computer-use in AI vote requests", () => {
  const src = readFileSync(new URL("../src/lib/ai.ts", import.meta.url), "utf8");
  assert.doesNotMatch(src, /tools\s*:|tool_choice/);
  assert.match(src, /thinking: \{ type: "disabled" \}/);
  assert.doesNotMatch(src, /temperature:/);
});

test("fault injection: missing AI keys fail closed (not_run, never BUY)", async () => {
  const ds = process.env.DEEPSEEK_API_KEY, or = process.env.OPENROUTER_API_KEY;
  delete process.env.DEEPSEEK_API_KEY; delete process.env.OPENROUTER_API_KEY;
  try {
    assert.equal((await deepseekVerdict({})).verdict, "not_run");
    assert.equal((await jevVerdict({})).verdict, "not_run");
  } finally {
    if (ds) process.env.DEEPSEEK_API_KEY = ds;
    if (or) process.env.OPENROUTER_API_KEY = or;
  }
});

import { withholdCode } from "../src/lib/ai.ts";
test("research: WITHHOLD reason codes stable + fail-closed", () => {
  assert.equal(withholdCode("BUY"), "none");
  assert.equal(withholdCode("HOLD"), "withhold_hold");
  assert.equal(withholdCode("not_run"), "withhold_not_run");
  assert.equal(withholdCode("garbage"), "withhold_unparseable");
  assert.equal(withholdCode(undefined), "withhold_unparseable");
});
