// Sign-in scopes (openid + exact registered read scopes),
// unfinished-sign-in detection, visible error + retry, humanizer /
// UI-UX standing rules. Builders Portal inspection 2026-12-14:
// app Active, redirect exact, prefixed read scopes registered,
// openid not listed and not requested; identity via userinfo.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  ETORO_FUTURE_READ_SCOPES,
  ETORO_OAUTH_SCOPES,
  ETORO_SCOPE_GUIDANCE,
  ETORO_SCOPE_PARAM,
} from "../src/lib/etoro.ts";
import {
  OPERATOR_SCOPE_WARNING,
  SIGN_IN_ATTEMPT_KEY,
  SIGN_IN_ATTEMPT_WINDOW_MS,
  signInDidNotFinish,
} from "../src/lib/auth-journey.ts";

const read = (rel: string) => readFileSync(rel, "utf8");

test("authorize scope is only exact registered scopes, no openid", () => {
  assert.deepEqual([...ETORO_OAUTH_SCOPES], [
    "email",
    "profile",
    "etoro-public:trade.real:read",
    "etoro-public:trade.demo:read",
    "etoro-public:market-data:read",
    "etoro-public:money.balance:read",
  ]);
  assert.equal(
    ETORO_SCOPE_PARAM,
    "email profile etoro-public:trade.real:read etoro-public:trade.demo:read etoro-public:market-data:read etoro-public:money.balance:read",
  );
  assert.ok(!ETORO_SCOPE_PARAM.includes("openid"));
  for (const scope of ETORO_FUTURE_READ_SCOPES) {
    assert.ok(ETORO_SCOPE_PARAM.includes(scope), `${scope} is requested today`);
  }
  assert.ok(!ETORO_SCOPE_PARAM.includes("write"));
  const connect = read("src/app/api/connect/route.ts");
  assert.match(connect, /scope: ETORO_SCOPE_PARAM/);
});

test("guidance names exact registered scopes and the openid gap", () => {
  for (const scope of [
    "etoro-public:trade.real:read",
    "etoro-public:trade.demo:read",
    "etoro-public:market-data:read",
  ]) {
    assert.ok(ETORO_SCOPE_GUIDANCE.includes(scope), `guidance names ${scope}`);
    assert.ok(OPERATOR_SCOPE_WARNING.includes(scope), `operator warning names ${scope}`);
  }
  assert.match(ETORO_SCOPE_GUIDANCE, /only scopes registered/);
  assert.match(ETORO_SCOPE_GUIDANCE, /openid is not registered/);
  assert.match(OPERATOR_SCOPE_WARNING, /openid is not registered and is not requested/);
  const doc = read("docs/etoro-integration.md");
  assert.match(doc, /Requested at sign-in today: only scopes registered/);
  assert.match(doc, /Never used/);
  assert.match(doc, /After a live sign-in passes/);
  // No surface may claim the exact scopes are requested today.
  for (const rel of ["src/lib/etoro.ts", "src/lib/auth-journey.ts", "docs/etoro-integration.md"]) {
    assert.ok(
      !/exact read-only scopes|exactly the four scopes/.test(read(rel)),
      `${rel} must not claim exact scopes are requested`,
    );
  }
});

test("unfinished sign-in detection: marker, window, connected state", () => {
  const now = Date.parse("2026-12-14T16:00:00Z");
  assert.equal(signInDidNotFinish({ startedAtMs: now - 60_000, nowMs: now, connected: false }), true);
  assert.equal(signInDidNotFinish({ startedAtMs: now - 60_000, nowMs: now, connected: true }), false);
  assert.equal(signInDidNotFinish({ startedAtMs: now - 60_000, nowMs: now, connected: undefined }), false);
  assert.equal(signInDidNotFinish({ startedAtMs: null, nowMs: now, connected: false }), false);
  assert.equal(signInDidNotFinish({ startedAtMs: Number.NaN, nowMs: now, connected: false }), false);
  assert.equal(
    signInDidNotFinish({ startedAtMs: now - SIGN_IN_ATTEMPT_WINDOW_MS - 1, nowMs: now, connected: false }),
    false,
    "stale marker from an old visit stays silent",
  );
  assert.equal(signInDidNotFinish({ startedAtMs: now + 60_000, nowMs: now, connected: false }), false);
  assert.equal(SIGN_IN_ATTEMPT_KEY, "ztt-signin-started-at");
});

test("login shows a visible error with a working retry on every failure path", () => {
  const portal = read("src/components/LoginPortal.tsx");
  // Marker set before redirect, checked on mount and back-button return.
  assert.match(portal, /sessionStorage\.setItem\(SIGN_IN_ATTEMPT_KEY/);
  assert.match(portal, /signInDidNotFinish\(/);
  assert.match(portal, /addEventListener\("pageshow"/);
  assert.match(portal, /Sign-in did not finish/);
  assert.match(portal, /nothing was connected and nothing was traded/);
  // Start failure and unfinished attempt both retry through connect.
  assert.ok((portal.match(/Try signing in again/g) ?? []).length >= 2);
  assert.match(portal, /connect\.isError/);
  assert.match(portal, /<ErrorBanner/);
  // Callback error banner retries with account and returnTo preserved.
  const banner = read("src/app/login/ConnectErrorBanner.tsx");
  assert.match(banner, /useEtoroConnect\(returnTo\)/);
  assert.match(banner, /validateReturnTo/);
  assert.match(banner, /Try signing in again/);
  assert.match(banner, /onRetry=\{\(\) => connect\.mutate\(\)\}/);
  // A successful landing clears the marker, and privacy discloses it.
  assert.match(read("src/components/AppShell.tsx"), /removeItem\(SIGN_IN_ATTEMPT_KEY\)/);
  assert.match(read("src/app/(app)/privacy/page.tsx"), /ztt-signin-started-at/);
  // Error banner itself announces and gives a 44px target.
  const states = read("src/components/ui/states.tsx");
  assert.match(states, /role="alert"/);
  assert.match(states, /min-h-11/);
});

test("humanizer vendored pinned with MIT licence in both mirrors", () => {
  for (const base of [".agents/skills/humanizer", ".claude/skills/humanizer"]) {
    const skill = read(`${base}/SKILL.md`);
    assert.match(skill, /name: humanizer/);
    assert.match(skill, /license: MIT/);
    assert.match(read(`${base}/LICENSE`), /MIT License/);
    assert.match(read(`${base}/LICENSE`), /Siqi Chen/);
    assert.match(read(`${base}/NOTICE.md`), /a7d8ee075f06e624024beac0d4485b179a5e16ab/);
    assert.match(read(`${base}/NOTICE.md`), /blader\/humanizer/);
  }
  assert.equal(
    read(".agents/skills/humanizer/SKILL.md"),
    read(".claude/skills/humanizer/SKILL.md"),
    "mirrors must not drift",
  );
  const agents = read("AGENTS.md");
  assert.match(agents, /humanizer, always/);
  assert.match(agents, /docs\/humanizer\.md/);
  assert.match(read("docs/humanizer.md"), /Coverage: 2026-12-14 pass/);
});

test("UI/UX standing rules recorded with provenance and conflicts", () => {
  const doc = read("docs/ui-ux-rules.md");
  for (const name of [
    "frontend-design",
    "design-taste-frontend",
    "emil-design-eng",
    "impeccable",
    "ui-ux-pro-max",
    "web-design-guidelines",
    "WCAG 2.2",
    "better-interface",
    "ux-heuristics",
    "audit-ai-design-slop",
    "apple-design",
    "ux-discovery-interviewer",
    "figma-ai-bridge",
    "ui-skills.com",
    "claudeskills.info",
    "aiuxplayground",
    "awesome-ux-skills",
  ]) {
    assert.ok(doc.includes(name), `docs/ui-ux-rules.md covers ${name}`);
  }
  assert.match(doc, /stricter rule\s+wins/);
  assert.match(doc, /No licence file found/);
  assert.match(doc, /were not installed/);
  for (const base of [".agents/skills/ui-ux-standing-rules", ".claude/skills/ui-ux-standing-rules"]) {
    assert.match(read(`${base}/SKILL.md`), /name: ui-ux-standing-rules/);
    assert.match(read(`${base}/NOTICE.md`), /Original summary/);
  }
  assert.match(read("AGENTS.md"), /standing rule set, always/);
});

test("copy pass preserved labels, risk lines and scope honesty", () => {
  const portal = read("src/components/LoginPortal.tsx");
  assert.match(portal, /Real account · read-only/);
  assert.match(portal, /Demo account · optional/);
  assert.match(portal, /Paper trading · no real orders/);
  assert.match(portal, /Not financial advice\. You can lose money\./);
  assert.match(portal, /your email and profile, and read-only access/);
  const login = read("src/app/login/page.tsx");
  assert.match(login, /Nothing traded for you\./);
  assert.match(login, /Real is the default\. Demo is optional\./);
});

test("no ID token: userinfo subject creates session, failure fails closed", async () => {
  const { processCallback, buildOAuthStatePayload, oauthFlowCookieName } =
    await import("../src/lib/callback.ts");
  const payload = buildOAuthStatePayload({
    state: "state-token-123456",
    verifier: "verifier-token-123456",
    account: "real",
    returnTo: "/portfolio",
    nonce: null,
  });
  const cookie = {
    name: oauthFlowCookieName("state-token-123456"),
    value: `${encodeURIComponent(payload)}.sig`,
  };
  const base = {
    exchangeCode: async () => ({ access_token: "access-token-value" }),
    validateIdToken: async () => { throw new Error("must not be called"); },
    encryptSession: (plain: string) => `enc:${plain}`,
    verifySigned: () => true,
    hashSubject: (sub: string) => `hash:${sub}`,
  };
  const ok = await processCallback(
    { code: "code-value", state: "state-token-123456", oauthCookies: [cookie] },
    { ...base, fetchUserinfoSubject: async () => "user-subject-1" },
  );
  assert.ok(ok.sessionCookie, "userinfo subject creates a session");
  assert.match(ok.location, /\/portfolio\?connected=1/);
  const bad = await processCallback(
    { code: "code-value", state: "state-token-123456", oauthCookies: [cookie] },
    { ...base, fetchUserinfoSubject: async () => { throw new Error("userinfo down"); } },
  );
  assert.equal(bad.sessionCookie, null);
  assert.match(bad.location, /error=id_token_missing/);
  const none = await processCallback(
    { code: "code-value", state: "state-token-123456", oauthCookies: [cookie] },
    base,
  );
  assert.equal(none.sessionCookie, null, "no identity source fails closed");
});
