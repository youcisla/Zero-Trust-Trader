import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { createHash } from "node:crypto";
import {
  discovery,
  exchangeCode,
  fetchPortfolio,
  revokeToken,
  validateIdToken,
} from "@/lib/etoro";
import { fernetDecrypt, fernetEncrypt, pkcePair, randomToken, signValue, verifySigned } from "@/lib/crypto";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function redirectUri(): string {
  return process.env.ETORO_REDIRECT_URI ?? "";
}

function cookieOpts(maxAge: number) {
  return { httpOnly: true, secure: true, sameSite: "lax" as const, path: "/", maxAge };
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const action = url.searchParams.get("action") ?? "status";
  const jar = await cookies();

  if (action === "status") {
    return NextResponse.json({
      connected: Boolean(jar.get("ztt_etoro")),
      mode: "demo-read-only",
      trading_enabled: false,
      needs_setup: !process.env.ETORO_CLIENT_ID,
    });
  }

  if (action === "start") {
    if (!process.env.ETORO_CLIENT_ID || !process.env.APP_SECRET) {
      return NextResponse.json(
        {
          error: "not_configured",
          message:
            "Set ETORO_CLIENT_ID, ETORO_CLIENT_SECRET, ETORO_REDIRECT_URI and APP_SECRET in Vercel env vars first. Register the app at https://api-portal.etoro.com/",
        },
        { status: 501 },
      );
    }
    const disc = await discovery();
    const { verifier, challenge } = pkcePair();
    const st = randomToken();
    const payload = `${st}.${verifier}`;
    const authUrl =
      `${disc.authorization_endpoint}?` +
      new URLSearchParams({
        client_id: process.env.ETORO_CLIENT_ID,
        response_type: "code",
        scope: "openid",
        redirect_uri: redirectUri(),
        state: st,
        code_challenge: challenge,
        code_challenge_method: "S256",
      }).toString();
    const res = NextResponse.json({ redirect_to: authUrl });
    res.cookies.set("ztt_oauth", `${encodeURIComponent(payload)}.${signValue(payload)}`, {
      httpOnly: true, secure: true, sameSite: "lax", path: "/api/connect", maxAge: 600,
    });
    return res;
  }

  if (action === "callback") {
    const code = url.searchParams.get("code") ?? "";
    const stateParam = url.searchParams.get("state") ?? "";
    const raw = jar.get("ztt_oauth")?.value ?? "";
    try {
      const sig = raw.split(".").slice(-1)[0];
      const payload = decodeURIComponent(raw.slice(0, raw.length - sig.length - 1));
      const [savedState, verifier] = payload.split(".", 2);
      if (!verifySigned(payload, sig) || savedState !== stateParam || !code) {
        throw new Error("state mismatch");
      }
      const tok = await exchangeCode(code, redirectUri(), verifier);
      if (!tok.access_token) {
        return NextResponse.json({ error: "token_exchange_failed" }, { status: 400 });
      }
      let subHash: string | null = null;
      if (tok.id_token) {
        try {
          const sub = await validateIdToken(tok.id_token, process.env.ETORO_CLIENT_ID ?? "");
          subHash = createHash("sha256").update(sub).digest("hex").slice(0, 16);
        } catch (e) {
          return NextResponse.json({ error: "id_token_invalid", message: String(e) }, { status: 400 });
        }
      }
      const res = NextResponse.json({ connected: true, mode: "demo-read-only" });
      res.cookies.set(
        "ztt_etoro",
        encodeURIComponent(fernetEncrypt(JSON.stringify({ t: tok.access_token, u: subHash }))),
        cookieOpts(3600),
      );
      res.cookies.set("ztt_oauth", "", { path: "/api/connect", maxAge: 0 });
      return res;
    } catch {
      return NextResponse.json(
        { error: "invalid_state", message: "OAuth state check failed. Start again." },
        { status: 400 },
      );
    }
  }

  if (action === "portfolio") {
    const blob = jar.get("ztt_etoro")?.value;
    if (!blob) {
      return NextResponse.json(
        { error: "not_connected", message: "Connect eToro first: /api/connect?action=start" },
        { status: 401 },
      );
    }
    try {
      const token = JSON.parse(fernetDecrypt(decodeURIComponent(blob))).t as string;
      // Demo (default, safe) or Real (read-only here too). Real is READ-ONLY:
      // no order endpoint exists; a Real trade is always a manual ticket
      // the user places in eToro itself.
      const account = (url.searchParams.get("account") ?? "demo").toLowerCase();
      if (account !== "demo" && account !== "real") {
        return NextResponse.json({ error: "bad_account", message: "account must be demo or real" }, { status: 400 });
      }
      const data = await fetchPortfolio(token, account);
      return NextResponse.json({
        mode: `${account}-read-only`,
        account,
        portfolio: data,
        note: "Read-only. This app cannot place orders or create eToro accounts — to open a new Demo/Real account, use eToro itself: https://www.etoro.com/",
      });
    } catch {
      return NextResponse.json(
        { error: "bad_token", message: "Token cookie invalid or APP_SECRET changed. Reconnect." },
        { status: 401 },
      );
    }
  }

  if (action === "disconnect") {
    const blob = jar.get("ztt_etoro")?.value;
    if (blob) {
      try {
        const token = JSON.parse(fernetDecrypt(decodeURIComponent(blob))).t as string;
        await revokeToken(token);
      } catch {
        // best-effort revocation; the cookie is deleted regardless
      }
    }
    const res = NextResponse.json({ connected: false });
    res.cookies.set("ztt_etoro", "", { path: "/", maxAge: 0 });
    return res;
  }

  return NextResponse.json({ error: "unknown_action" }, { status: 400 });
}
