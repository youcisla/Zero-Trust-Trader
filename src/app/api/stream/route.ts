// Server-Sent Events: a live feed of status + activity.
// Honest limits: on Vercel serverless a function lives at most 60s on the
// Hobby plan, so this stream sends a snapshot + a heartbeat, then closes
// after ~50s and the client reconnects. It is a complement to TanStack
// Query polling (60s scan/news, 30s status), not a persistent WebSocket —
// Vercel serverless cannot host a persistent WebSocket; that would need a
// separate host. No fake data: every event comes from the real state.

import { state } from "@/lib/state";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET() {
  const encoder = new TextEncoder();
  let closed = false;
  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: string, data: unknown) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        } catch {
          closed = true;
        }
      };
      send("snapshot", {
        ts: new Date().toISOString(),
        killSwitch: state.risk.killSwitch,
        paperTrades: state.paperTrades.length,
        activity: state.activity.slice(-5).reverse(),
        note: "Live feed. Reconnects automatically; on Vercel each connection lasts ~50s.",
      });
      const timer = setInterval(() => {
        send("heartbeat", {
          ts: new Date().toISOString(),
          killSwitch: state.risk.killSwitch,
          paperTrades: state.paperTrades.length,
          activity: state.activity.slice(-5).reverse(),
        });
      }, 20000);
      // Close before the 60s serverless limit so the client reconnects cleanly.
      setTimeout(() => {
        clearInterval(timer);
        closed = true;
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      }, 50000);
    },
    cancel() {
      closed = true;
    },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
