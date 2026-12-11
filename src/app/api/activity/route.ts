import { NextResponse } from "next/server";
import { state } from "@/lib/state";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json({
    activity: [...state.activity].reverse(),
    count: state.activity.length,
  });
}
