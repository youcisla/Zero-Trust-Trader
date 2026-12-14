// Sprint 3 slice D — security residuals SEC-09 / SEC-10 / SEC-13 /
// REG-02, scoped to src/lib/etoro.ts + src/lib/callback.ts.
//  SEC-09: raw eToro portfolio must not reach the browser (allowlist
//          sanitiser wired into fetchPortfolio/fetchPortfolioSummary).
//  SEC-10/REG-02: OIDC nonce generated/stored in the signed state
//          payload and validated against the ID token; mismatch fails
//          closed, legacy/absent-claim compatibility is explicit.
//  SEC-13: input validation residuals in those two files.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { SignJWT, exportJWK, generateKeyPair } from "jose";
import {
  buildOAuthStatePayload,
  generateOidcNonce,
  isValidOidcNonce,
  oidcNonceMatches,
  parseOAuthStatePayload,
  processCallback,
  type CallbackDeps,
} from "../src/lib/callback.ts";
import {
  EtoroError,
  etoroHumanError,
  exchangeCode,
  fetchPortfolio,
  fetchPortfolioSummary,
  fetchRates,
  sanitizeEtoroPortfolio,
  validateIdToken,
} from "../src/lib/etoro.ts";
import { summarizePortfolio } from "../src/lib/portfolio.ts";

// --- fetch / env scaffolding ---------------------------------------------

const savedEnv = { id: process.env.ETORO_CLIENT_ID, secret: process.env.ETORO_CLIENT_SECRET };
process.env.ETORO_CLIENT_ID = "client-1";
process.env.ETORO_CLIENT_SECRET = ["not", "a", "real", "value"].join("-");
after(() => {
  if (savedEnv.id === undefined) delete process.env.ETORO_CLIENT_ID;
  else process.env.ETORO_CLIENT_ID = savedEnv.id;
  if (savedEnv.secret === undefined) delete process.env.ETORO_CLIENT_SECRET;
  else process.env.ETORO_CLIENT_SECRET = savedEnv.secret;
});

const DISCOVERY = {
  issuer: "https://www.etoro.com",
  authorization_endpoint: "https://www.etoro.com/oauth/authorize",
  token_endpoint: "https://www.etoro.com/oauth/token",
  revocation_endpoint: "https://www.etoro.com/oauth/revoke",
  userinfo_endpoint: "https://www.etoro.com/oauth/userinfo",
  jwks_uri: "https://www.etoro.com/.well-known/jwks.json",
};

const { publicKey, privateKey } = await generateKeyPair("RS256", { extractable: true });
const jwk = await exportJWK(publicKey);
jwk.kid = "test-key";
jwk.alg = "RS256";
jwk.use = "sig";

function signIdToken(claims: Record<string, unknown>): Promise<string> {
  return new SignJWT(claims)
    .setProtectedHeader({ alg: "RS256", kid: "test-key" })
    .setIssuer("https://www.etoro.com")
    .setAudience("client-1")
    .setSubject("subject-1")
    .setIssuedAt()
    .setExpirationTime("5m")
    .sign(privateKey);
}

const jsonRes = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

type FetchCall = { url: string; init?: RequestInit };
function stubFetch(handler: (url: string, init?: RequestInit) => Response): {
  calls: FetchCall[];
  restore: () => void;
} {
  const orig = globalThis.fetch;
  const calls: FetchCall[] = [];
  globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    return handler(url, init);
  }) as typeof fetch;
  return { calls, restore: () => { globalThis.fetch = orig; } };
}

/** Discovery + JWKS always; everything else via the override. */
function etoroHandler(override: (url: string, init?: RequestInit) => Response) {
  return (url: string, init?: RequestInit): Response => {
    if (url.includes("openid-configuration")) return jsonRes(DISCOVERY);
    if (url.includes("jwks")) return jsonRes({ keys: [jwk] });
    return override(url, init);
  };
}

// --- SEC-09: portfolio sanitiser ------------------------------------------

const RAW_PORTFOLIO = {
  clientPortfolio: {
    credit: 1000,
    currency: "usd",
    cid: 424242,
    username: "private-user",
    email: "private@example.com",
    positions: [
      {
        positionID: 11, instrumentID: 1001, symbol: "AAPL", instrumentName: "Apple",
        isBuy: true, units: 2, openRate: 150, amount: 300,
        openDateTime: "2026-01-02T03:04:05Z",
        unrealizedPnL: { pnL: 20, internalNote: "strip-me" },
        leverage: 5, stopLossRate: 100, takeProfitRate: 999,
      },
    ],
    mirrors: [
      {
        mirrorID: 77, parentCID: 999, parentUsername: "copied-trader",
        positions: [
          { positionID: 12, instrumentID: 1002, symbol: "MSFT", isBuy: true, units: 1, openRate: 400, amount: 400, unrealizedPnL: { pnL: -5 } },
        ],
      },
    ],
    orders: [
      { orderID: 21, instrumentID: 1001, symbol: "AAPL", isBuy: true, amount: 50, rate: 140, secretField: "strip-me" },
    ],
    ordersForOpen: [],
    history: [
      { positionID: 31, instrumentID: 1001, symbol: "AAPL", netProfit: 12, closeDateTime: "2026-02-01T00:00:00Z", internalNote: "strip-me" },
    ],
    closedPositions: [],
    trades: [],
    bonusCredit: 123,
  },
  accountId: "acct-secret",
  sessionToken: "strip-me",
};

test("SEC-09 sanitiser strips unknown/raw fields at every level, keeps allowlisted ones", () => {
  const clean = sanitizeEtoroPortfolio(RAW_PORTFOLIO);
  const text = JSON.stringify(clean);
  for (const leaked of [
    "424242", "private-user", "private@example.com", "copied-trader",
    "acct-secret", "strip-me", "leverage", "stopLossRate", "mirrorID",
    "parentCID", "bonusCredit", "sessionToken", "internalNote",
  ]) {
    assert.ok(!text.includes(leaked), `sanitised portfolio must not contain ${leaked}`);
  }
  const cp = clean.clientPortfolio;
  assert.equal(cp.credit, 1000);
  assert.equal(cp.currency, "USD");
  assert.equal(cp.positions[0].symbol, "AAPL");
  assert.deepEqual(cp.positions[0].unrealizedPnL, { pnL: 20 });
  assert.equal(cp.mirrors[0].positions[0].symbol, "MSFT");
  assert.deepEqual(Object.keys(cp.mirrors[0]), ["positions"]);
  assert.equal(cp.orders[0].amount, 50);
  assert.equal(cp.history[0].netProfit, 12);
});

test("SEC-09 sanitiser drops wrong-typed values, caps strings/rows, survives garbage", () => {
  const clean = sanitizeEtoroPortfolio({
    clientPortfolio: {
      credit: "1000", // string money is not money
      currency: "USDD",
      positions: [
        {
          positionID: { evil: true }, instrumentID: "1001", symbol: 42,
          instrumentName: `A${"x".repeat(500)}\u0007`,
          isBuy: "yes", units: Number.NaN, amount: Number.POSITIVE_INFINITY, openRate: 10,
        },
        "not-an-object",
        null,
      ],
      mirrors: "nope",
    },
  });
  const cp = clean.clientPortfolio;
  assert.equal(cp.credit, undefined);
  assert.equal(cp.currency, undefined);
  assert.equal(cp.positions.length, 1);
  assert.equal(cp.positions[0].positionID, undefined);
  assert.equal(cp.positions[0].symbol, undefined);
  assert.equal(cp.positions[0].isBuy, undefined);
  assert.equal(cp.positions[0].units, undefined);
  assert.equal(cp.positions[0].amount, undefined);
  assert.equal(cp.positions[0].openRate, 10);
  assert.equal((cp.positions[0].instrumentName as string).length, 128);
  assert.ok(!(cp.positions[0].instrumentName as string).includes("\u0007"));
  assert.deepEqual(cp.mirrors, []);

  const many = sanitizeEtoroPortfolio({
    clientPortfolio: { positions: Array.from({ length: 2500 }, (_, i) => ({ positionID: i })) },
  });
  assert.equal(many.clientPortfolio.positions.length, 2000);

  for (const garbage of [null, undefined, "x", 42, [], { clientPortfolio: "x" }]) {
    const out = sanitizeEtoroPortfolio(garbage);
    assert.deepEqual(out.clientPortfolio.positions, []);
    assert.deepEqual(out.clientPortfolio.mirrors, []);
  }
  // Prototype-pollution shaped input cannot pollute via the allowlist.
  const polluted = JSON.parse('{"clientPortfolio":{"credit":1,"__proto__":{"polluted":true},"positions":[{"positionID":1,"__proto__":{"polluted":true}}]}}');
  sanitizeEtoroPortfolio(polluted);
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
});

test("SEC-09 sanitiser flags truncation with per-bucket counts when caps hit", () => {
  const whole = sanitizeEtoroPortfolio(RAW_PORTFOLIO);
  assert.equal(whole.truncated, false);
  assert.deepEqual(whole.counts.positions, { total: 1, returned: 1, omitted: 0 });
  assert.deepEqual(whole.counts.mirrors, { total: 1, returned: 1, omitted: 0 });
  assert.deepEqual(whole.counts.mirrorPositions, { total: 1, returned: 1, omitted: 0 });
  assert.deepEqual(whole.counts.orders, { total: 1, returned: 1, omitted: 0 });
  assert.deepEqual(whole.counts.trades, { total: 0, returned: 0, omitted: 0 });

  const capped = sanitizeEtoroPortfolio({
    clientPortfolio: {
      positions: Array.from({ length: 2500 }, (_, i) => ({ positionID: i })),
      // 501 mirrors: the mirror cap drops one; the retained first
      // mirror also busts the per-mirror position cap.
      mirrors: [
        { positions: Array.from({ length: 2001 }, (_, i) => ({ positionID: i })) },
        ...Array.from({ length: 500 }, () => ({ positions: [] })),
      ],
      orders: Array.from({ length: 2001 }, (_, i) => ({ orderID: i })),
      history: [{ positionID: 1 }, "not-an-object"],
    },
  });
  assert.equal(capped.truncated, true);
  assert.equal(capped.clientPortfolio.positions.length, 2000);
  assert.deepEqual(capped.counts.positions, { total: 2500, returned: 2000, omitted: 500 });
  assert.deepEqual(capped.counts.mirrors, { total: 501, returned: 500, omitted: 1 });
  assert.deepEqual(capped.counts.mirrorPositions, { total: 2001, returned: 2000, omitted: 1 });
  assert.deepEqual(capped.counts.orders, { total: 2001, returned: 2000, omitted: 1 });
  // Invalid rows count as omitted but do not by themselves set truncated.
  assert.deepEqual(capped.counts.history, { total: 2, returned: 1, omitted: 1 });
  const invalidOnly = sanitizeEtoroPortfolio({
    clientPortfolio: { history: [{ positionID: 1 }, "not-an-object"] },
  });
  assert.equal(invalidOnly.truncated, false);
  assert.deepEqual(invalidOnly.counts.history, { total: 2, returned: 1, omitted: 1 });

  for (const garbage of [null, "x", { clientPortfolio: "x" }]) {
    const out = sanitizeEtoroPortfolio(garbage);
    assert.equal(out.truncated, false);
    assert.deepEqual(out.counts.positions, { total: 0, returned: 0, omitted: 0 });
  }
});

test("SEC-09 sanitised copy summarises identically to the raw response", () => {
  assert.deepEqual(
    summarizePortfolio(sanitizeEtoroPortfolio(RAW_PORTFOLIO)),
    summarizePortfolio(RAW_PORTFOLIO),
  );
});

test("SEC-09 fetchPortfolioSummary returns only the sanitised copy; summary from full raw", async () => {
  const stub = stubFetch(etoroHandler((url) => {
    if (url.includes("/instruments/rates")) return jsonRes({ rates: [{ instrumentID: 1001, lastExecution: 160 }] });
    if (url.includes("/instruments?")) return jsonRes({ instrumentDisplayDatas: [{ instrumentID: 1001, symbolFull: "AAPL", instrumentDisplayName: "Apple Inc." }] });
    if (url.includes("/trading/info/portfolio")) return jsonRes(RAW_PORTFOLIO);
    return jsonRes({}, 404);
  }));
  try {
    const out = await fetchPortfolioSummary("access-token", "real");
    assert.equal(out.raw, out.portfolio);
    const text = JSON.stringify(out.portfolio);
    assert.ok(!text.includes("private-user") && !text.includes("strip-me"));
    assert.equal(out.summary.cash, 1000);
    assert.equal(out.summary.positions[0].symbol, "AAPL");
    assert.equal(out.summary.positions[0].currentPrice, 160);
  } finally {
    stub.restore();
  }
});

test("SEC-09 fetchPortfolio is sanitised and rejects a bad account before fetching", async () => {
  const stub = stubFetch(etoroHandler(() => jsonRes(RAW_PORTFOLIO)));
  try {
    const out = await fetchPortfolio("access-token", "demo");
    assert.ok(!JSON.stringify(out).includes("private@example.com"));
    assert.ok(stub.calls[0].url.includes("/demo/portfolio"));
    await assert.rejects(
      fetchPortfolio("access-token", "junk" as never),
      (e: unknown) => e instanceof EtoroError && e.code === "bad_account",
    );
    assert.equal(stub.calls.length, 1, "bad account must not fetch");
  } finally {
    stub.restore();
  }
});

// --- SEC-10 / REG-02: OIDC nonce -------------------------------------------

test("nonce generation and signed-state payload round-trip (Demo + returnTo preserved)", () => {
  const nonce = generateOidcNonce();
  assert.ok(isValidOidcNonce(nonce));
  assert.notEqual(generateOidcNonce(), nonce);
  const payload = buildOAuthStatePayload({
    state: "state1", verifier: "verifier1", account: "demo", returnTo: "/markets", nonce,
  });
  assert.deepEqual(parseOAuthStatePayload(payload), {
    state: "state1", verifier: "verifier1", account: "demo", returnTo: "/markets", nonce,
  });
  assert.throws(() =>
    buildOAuthStatePayload({ state: "a.b", verifier: "v", account: "real", returnTo: "/portfolio", nonce }),
  );
  assert.throws(() =>
    buildOAuthStatePayload({ state: "s", verifier: "v", account: "real", returnTo: "/portfolio", nonce: "short" }),
  );
});

test("legacy state payloads parse with nonce=null; malformed/extra segments fail", () => {
  assert.equal(parseOAuthStatePayload("state1.verifier1")?.nonce, null);
  assert.equal(parseOAuthStatePayload("state1.verifier1.demo")?.account, "demo");
  assert.equal(parseOAuthStatePayload("state1.verifier1.real." + Buffer.from("/portfolio").toString("base64url"))?.nonce, null);
  assert.equal(parseOAuthStatePayload("state1.verifier1.real." + Buffer.from("/portfolio").toString("base64url") + ".bad!nonce"), null);
  assert.equal(parseOAuthStatePayload("state1.verifier1.real." + Buffer.from("/portfolio").toString("base64url") + "." + "n".repeat(16) + ".extra"), null);
  assert.equal(parseOAuthStatePayload("onlyone"), null);
  assert.equal(parseOAuthStatePayload(""), null);
});

test("oidcNonceMatches: present claim must match; legacy/absent explicit", () => {
  const nonce = generateOidcNonce();
  assert.equal(oidcNonceMatches(nonce, nonce), true);
  assert.equal(oidcNonceMatches("n".repeat(16), nonce), false);
  assert.equal(oidcNonceMatches(42, nonce), false);
  assert.equal(oidcNonceMatches(null, nonce), false);
  assert.equal(oidcNonceMatches(undefined, nonce), true); // provider did not echo — documented
  assert.equal(oidcNonceMatches("anything", null), true); // legacy cookie — documented
});

const fakeJwt = (claims: Record<string, unknown>): string =>
  `${Buffer.from('{"alg":"RS256"}').toString("base64url")}.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.sig`;

function callbackDeps(idToken: string, seen: { nonce?: string | null; exchanges: number }): CallbackDeps {
  return {
    exchangeCode: async () => {
      seen.exchanges++;
      return { access_token: "tok123", id_token: idToken };
    },
    validateIdToken: async (_t, expectedNonce) => {
      seen.nonce = expectedNonce;
      return "subject-1";
    },
    encryptSession: (plain) => `enc(${plain})`,
    verifySigned: (_payload, sig) => sig === "sig",
    hashSubject: (sub) => `hash:${sub}`,
  };
}
const cookieFor = (payload: string): string => `${encodeURIComponent(payload)}.sig`;

test("callback: matching nonce succeeds (Real default), validator receives expected nonce", async () => {
  const nonce = generateOidcNonce();
  const payload = buildOAuthStatePayload({
    state: "state1", verifier: "verifier1", account: "real", returnTo: "/portfolio", nonce,
  });
  const seen = { exchanges: 0 } as { nonce?: string | null; exchanges: number };
  const res = await processCallback(
    { code: "auth-code", state: "state1", rawCookie: cookieFor(payload) },
    callbackDeps(fakeJwt({ sub: "subject-1", nonce }), seen),
  );
  assert.equal(res.location, "/portfolio?connected=1&account=real");
  assert.ok(res.sessionCookie);
  assert.equal(seen.nonce, nonce);
});

test("callback: mismatched or non-string nonce claim fails closed, no session", async () => {
  const nonce = generateOidcNonce();
  const payload = buildOAuthStatePayload({
    state: "state1", verifier: "verifier1", account: "demo", returnTo: "/portfolio", nonce,
  });
  for (const claim of ["n".repeat(16), 42, null]) {
    const seen = { exchanges: 0 };
    const res = await processCallback(
      { code: "auth-code", state: "state1", rawCookie: cookieFor(payload) },
      callbackDeps(fakeJwt({ sub: "subject-1", nonce: claim }), seen),
    );
    assert.ok(res.location.startsWith("/login?error=id_token_nonce_mismatch"), res.location);
    assert.ok(res.location.includes("account=demo"), res.location);
    assert.equal(res.sessionCookie, null);
  }
  // Undecodable token + stored nonce also fails closed.
  const seen = { exchanges: 0 };
  const res = await processCallback(
    { code: "auth-code", state: "state1", rawCookie: cookieFor(payload) },
    callbackDeps("not-a-jwt", seen),
  );
  assert.ok(res.location.startsWith("/login?error=id_token_nonce_mismatch"), res.location);
  assert.equal(res.sessionCookie, null);
});

test("callback: absent nonce claim and legacy cookie are explicit compatibility paths", async () => {
  const nonce = generateOidcNonce();
  const payload = buildOAuthStatePayload({
    state: "state1", verifier: "verifier1", account: "real", returnTo: "/portfolio", nonce,
  });
  const seen1 = { exchanges: 0 };
  const absent = await processCallback(
    { code: "auth-code", state: "state1", rawCookie: cookieFor(payload) },
    callbackDeps(fakeJwt({ sub: "subject-1" }), seen1),
  );
  assert.ok(absent.location.startsWith("/portfolio?connected=1"), absent.location);

  const seen2 = { exchanges: 0 } as { nonce?: string | null; exchanges: number };
  const legacy = await processCallback(
    { code: "auth-code", state: "state1", rawCookie: cookieFor("state1.verifier1") },
    callbackDeps(fakeJwt({ sub: "subject-1", nonce: "n".repeat(16) }), seen2),
  );
  assert.ok(legacy.location.startsWith("/portfolio?connected=1&account=real"), legacy.location);
  assert.equal(seen2.nonce, null);
});

test("validateIdToken enforces nonce against a real RS256/JWKS token", async () => {
  const nonce = generateOidcNonce();
  const stub = stubFetch(etoroHandler(() => jsonRes({}, 404)));
  try {
    assert.equal(await validateIdToken(await signIdToken({ nonce }), "client-1", nonce), "subject-1");
    await assert.rejects(
      validateIdToken(await signIdToken({ nonce: "n".repeat(16) }), "client-1", nonce),
      /nonce mismatch/,
    );
    // Absent claim: accepted until eToro echo is verified live (documented).
    assert.equal(await validateIdToken(await signIdToken({}), "client-1", nonce), "subject-1");
    // Legacy: no expected nonce.
    assert.equal(await validateIdToken(await signIdToken({ nonce: "n".repeat(16) }), "client-1", null), "subject-1");
    await assert.rejects(validateIdToken(await signIdToken({ nonce }), "client-1", "bad!"), /malformed/);
    await assert.rejects(validateIdToken("not a jwt", "client-1", nonce), /malformed/);
    await assert.rejects(validateIdToken(await signIdToken({ nonce }), "", nonce), /not configured/);
  } finally {
    stub.restore();
  }
});

// --- SEC-13: input validation residuals ------------------------------------

test("callback rejects oversized/malformed inputs before token exchange", async () => {
  const seen = { exchanges: 0 };
  const deps = callbackDeps(fakeJwt({ sub: "subject-1" }), seen);
  const good = cookieFor("state1.verifier1");
  for (const input of [
    { code: "x".repeat(3000), state: "state1", rawCookie: good },
    { code: "has space", state: "state1", rawCookie: good },
    { code: "auth-code", state: "state1", rawCookie: "%E0%A4%A.sig" },
    { code: "auth-code", state: "state1", rawCookie: "nodot" },
    { code: "auth-code", state: "state1", rawCookie: cookieFor("state1.verifier1.real." + Buffer.from("/portfolio").toString("base64url") + "." + "n".repeat(16) + ".extra") },
    { code: "auth-code", state: "state1", rawCookie: "x".repeat(5000) },
  ]) {
    const res = await processCallback(input, deps);
    assert.ok(res.location.startsWith("/login?error=invalid_state"), res.location);
    assert.equal(res.sessionCookie, null);
  }
  assert.equal(seen.exchanges, 0);
});

test("callback rejects non-string / whitespace tokens from the exchange", async () => {
  const good = cookieFor("state1.verifier1");
  for (const tok of [
    { access_token: 123, id_token: fakeJwt({ sub: "s" }) },
    { access_token: "tok with space", id_token: fakeJwt({ sub: "s" }) },
    { access_token: "tok123", id_token: 42 },
  ]) {
    const deps: CallbackDeps = {
      ...callbackDeps(fakeJwt({ sub: "s" }), { exchanges: 0 }),
      exchangeCode: async () => tok as never,
    };
    const res = await processCallback({ code: "auth-code", state: "state1", rawCookie: good }, deps);
    assert.ok(res.location.startsWith("/login?error="), res.location);
    assert.equal(res.sessionCookie, null);
  }
});

test("exchangeCode strips extra token fields and fails closed on error responses", async () => {
  const verifier = "v".repeat(43);
  let tokenBody: unknown = {
    access_token: "tok123", id_token: "id123", refresh_token: "must-not-propagate",
    token_type: "Bearer", scope: "openid",
  };
  let tokenStatus = 200;
  const stub = stubFetch(etoroHandler((url) => {
    if (url.includes("/oauth/token")) return jsonRes(tokenBody, tokenStatus);
    return jsonRes({}, 404);
  }));
  try {
    const ok = await exchangeCode("auth-code", "https://example.com/cb", verifier);
    assert.deepEqual(ok, { access_token: "tok123", id_token: "id123" });

    tokenStatus = 400;
    tokenBody = { access_token: "tok123", error: "invalid_grant" };
    assert.deepEqual(await exchangeCode("auth-code", "https://example.com/cb", verifier), { error: "invalid_grant" });

    const callsBefore = stub.calls.length;
    assert.deepEqual(await exchangeCode("bad code", "https://example.com/cb", verifier), { error: "invalid_token_request" });
    assert.deepEqual(await exchangeCode("auth-code", "https://example.com/cb", "short"), { error: "invalid_token_request" });
    assert.equal(stub.calls.length, callsBefore, "malformed exchange must not fetch");

    delete process.env.ETORO_CLIENT_SECRET;
    try {
      assert.deepEqual(await exchangeCode("auth-code", "https://example.com/cb", verifier), { error: "etoro_not_configured" });
      assert.equal(stub.calls.length, callsBefore, "unconfigured exchange must not fetch");
    } finally {
      process.env.ETORO_CLIENT_SECRET = ["not", "a", "real", "value"].join("-");
    }
  } finally {
    stub.restore();
  }
});

// No exported raw eToro search remains: searchInstruments returned the
// unallowlisted market-data response and had no caller, so it was
// deleted rather than sanitised into a shape nothing consumes.
test("fetchRates filters ids/rates", async () => {
  const stub = stubFetch(etoroHandler((url) => {
    if (url.includes("/instruments/rates")) {
      return jsonRes({
        rates: [
          { instrumentID: 1001, lastExecution: 160 },
          { instrumentID: 1002, lastExecution: -3, bid: 0, ask: Number.NaN },
          { instrumentID: "1003", lastExecution: 10 },
          { instrumentID: 1004, bid: 55 },
          "garbage",
        ],
      });
    }
    return jsonRes({}, 404);
  }));
  try {
    const rates = await fetchRates("tok", [1001, 1001, -1, 0, 1.5, Number.NaN, 1004]);
    assert.deepEqual([...rates.entries()].sort(), [[1001, 160], [1004, 55]]);
    const ratesUrl = stub.calls.at(-1)!.url;
    assert.ok(ratesUrl.includes("instrumentIds=1001,1004"), ratesUrl);
    assert.deepEqual([...(await fetchRates("tok", [])).entries()], []);
  } finally {
    stub.restore();
  }
});

test("etoroHumanError cannot be used to inject markup via `what`", () => {
  const err = etoroHumanError(503, "<script>alert(1)</script> portfolio");
  assert.ok(!err.message.includes("<") && !err.message.includes(">"), err.message);
  assert.equal(etoroHumanError(Number.NaN, "portfolio").code, "etoro_request_failed");
});
