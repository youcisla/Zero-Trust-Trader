import { NextResponse } from "next/server";
import { scanAll } from "@/lib/yahoo";

export const dynamic = "force-dynamic";

export async function GET() {
  const rows = await scanAll();
  return NextResponse.json({
    status: "ok",
    mode: "paper-only, no live orders",
    deepseek_configured: Boolean(process.env.DEEPSEEK_API_KEY),
    jev_configured: Boolean(process.env.OPENROUTER_API_KEY),
    etoro_configured: Boolean(process.env.ETORO_API_KEY && process.env.ETORO_USER_KEY),
    trade_republic_configured: false,
    top: rows.slice(0, 5),
    bottom: rows.slice(-5),
    rows,
    n: rows.length,
    as_of: new Date().toISOString(),
  });
}
