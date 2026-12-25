import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { createHash } from "node:crypto";
import ts from "typescript";

// Run the actual route with in-memory dependencies. No broker, network,
// mutable process environment or database is available to the handler.
const source = readFileSync(new URL("../src/app/api/paper-trades/route.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
});
function route(durability: string, killSwitch: boolean, operator = true, count = 1) {
  const handlers = {} as { GET(): Promise<Response>; POST(req: Request): Promise<Response> };
  const mocks = {
    NextResponse: Response, cookies: () => ({ getAll: () => [] }), createHash,
    readSession: () => operator ? { u: "test" } : null, assembleSessionCookie: () => "",
    practiceStorage: "postgres", readPractice: () => Promise.resolve(Array(count).fill({ ticker: "TEST" })),
    sessionHistory: (book: unknown[]) => book, openPositions: () => [], originAllowed: () => true, rateLimit: () => ({ ok: true }),
    loadRiskState: () => ({ durability, risk: { killSwitch, maxPositionEur: 20 }, buyAllowed: true, revision: "5" }),
  };
  runInNewContext(outputText, { exports: handlers, require: () => mocks, process: { env: { OWNER_ETORO_SUB: "test" } } });
  return handlers;
}

test("stopped and unverifiable journals keep history readable and reject writes", async () => {
  for (const [mode, stop, expected] of [
    ["durable", true, 403], ["unavailable", true, 503], ["ephemeral", false, 503],
  ] as const) {
    const api = route(mode, stop);
    const journal = await (await api.GET()).json();
    assert.equal(journal.canWrite, false);
    assert.match(journal.writeBlock, expected === 403 ? /kill-switch/ : /verified/);
    assert.equal(journal.trades.length, 1);
    const post = await api.POST(new Request("http://localhost/api/paper-trades", {
      method: "POST", body: JSON.stringify({ idempotency_key: "test" }),
    }));
    assert.equal(post.status, expected);
  }
});

test("only an authorized operator with an open, verified journal sees write access", async () => {
  const open = await (await route("durable", false).GET()).json();
  assert.equal(open.canWrite, true);
  assert.equal(open.maxPositionEur, 20);
  assert.equal(open.writeBlock, null);
  const guest = await (await route("durable", false, false).GET()).json();
  assert.equal(guest.canWrite, false);
  assert.equal(guest.trades.length, 0);
  assert.match(guest.writeBlock, /operator/);
  const full = await (await route("durable", false, true, 500).GET()).json();
  assert.equal(full.canWrite, false);
  assert.match(full.writeBlock, /full/);
});
