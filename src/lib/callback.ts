// eToro OAuth callback processing, isolated from Next.js so it can be
// unit-tested with a mocked token exchange (scripts/test-callback.ts).
// The browser must NEVER land on raw JSON after connecting: success and
// failure both redirect to a human page (/portfolio on success,
// /login on failure), which shows a human message.
import { parseAccount } from "./account";
import { connectedLanding, validateReturnTo } from "./auth-journey";

export type CallbackDeps = {
  exchangeCode: (code: string, verifier: string) => Promise<{ access_token?: string; id_token?: string }>;
  validateIdToken: (idToken: string) => Promise<string>;
  encryptSession: (plain: string) => string;
  verifySigned: (payload: string, sig: string) => boolean;
  hashSubject: (sub: string) => string;
};

export type CallbackResult = {
  location: string;
  sessionCookie: string | null;
};

const fail = (code: string, returnTo = "/portfolio", account = "real"): CallbackResult => ({
  location: `/login?error=${encodeURIComponent(code)}&returnTo=${encodeURIComponent(validateReturnTo(returnTo))}&account=${account === "demo" ? "demo" : "real"}`,
  sessionCookie: null,
});

export async function processCallback(
  input: { code: string; state: string; rawCookie: string; providerError?: string },
  deps: CallbackDeps,
): Promise<CallbackResult> {
  try {
    const raw = input.rawCookie;
    const sig = raw.split(".").slice(-1)[0] ?? "";
    const payload = decodeURIComponent(raw.slice(0, raw.length - sig.length - 1));
    const [savedState, verifier, savedAccount, savedReturnTo] = payload.split(".", 4);
    let returnTo = "/portfolio";
    if (savedReturnTo) {
      try {
        returnTo = validateReturnTo(
          Buffer.from(savedReturnTo, "base64url").toString("utf8"),
        );
      } catch {
        returnTo = "/portfolio";
      }
    }
    // Chosen account travels in the signed OAuth payload so it survives
    // the redirect. Missing/invalid = Real, the default on connection.
    const account = parseAccount(savedAccount);
    if (input.providerError) return fail("etoro_denied", returnTo, account);
    if (!raw || !deps.verifySigned(payload, sig) || savedState !== input.state || !input.code || !verifier) {
      return fail("invalid_state", returnTo, account);
    }
    const tok = await deps.exchangeCode(input.code, verifier);
    if (!tok.access_token) return fail("token_exchange_failed", returnTo, account);
    // ID token is REQUIRED (scope=openid): no validated identity, no session.
    if (!tok.id_token) return fail("id_token_missing", returnTo, account);
    let subHash: string;
    try {
      subHash = deps.hashSubject(await deps.validateIdToken(tok.id_token));
    } catch {
      return fail("id_token_invalid", returnTo, account);
    }
    const nowSec = Math.floor(Date.now() / 1000);
    return {
      location: connectedLanding(account, returnTo),
      sessionCookie: encodeURIComponent(
        deps.encryptSession(
          JSON.stringify({ t: tok.access_token, u: subHash, iat: nowSec, exp: nowSec + 3600, a: account }),
        ),
      ),
    };
  } catch {
    return fail("callback_failed");
  }
}
