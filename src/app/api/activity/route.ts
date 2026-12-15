import { NextResponse } from "next/server";
import { assembleSessionCookie } from "@/lib/session-cookie";
import { cookies } from "next/headers";
import { state } from "@/lib/state";
import { requireOperator } from "@/lib/guards";
import { NO_STORE } from "@/lib/ratelimit";

export const dynamic = "force-dynamic";

// Activity is operator data (SEC-08): full entries require a session;
// anonymous callers get counts only, and nothing is cacheable.
export async function GET() {
  const jar = await cookies();
  const session = requireOperator(assembleSessionCookie(jar.getAll())).ok && Boolean(process.env.OWNER_ETORO_SUB?.trim());
  if (!session) {
    return NextResponse.json(
      {
        activity: [],
        count: state.activity.length,
        note: "Activity details require a configured operator session; anonymous view is counts only. In-memory per instance, resets on cold start.",
      },
      { headers: NO_STORE },
    );
  }
  return NextResponse.json(
    { activity: [...state.activity].reverse(), count: state.activity.length },
    { headers: NO_STORE },
  );
}
