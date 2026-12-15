import type { Decision } from "./types";

export const jobs = {
  safety: ["Account controls", "Check limits and practice records"],
  reuse: ["Recorded result", "Reuse a matching decision without new votes"],
  evidence: ["Research", "Collect price history, fundamentals and news"],
  risk: ["Risk officer", "Test costs, concentration and veto rules"],
  deepseek: ["DeepSeek", "Challenge the thesis against cited evidence"],
  jev: ["Jev", "Estimate the chance of a gain above 5% in 30 days"],
  record: ["Decision journal", "Apply the final checks and record the result"],
} as const;
export type Job = keyof typeof jobs;
export type Progress = {
  job: Job;
  state: "running" | "finished" | "skipped" | "unavailable";
  ms: number | null;
};
export type Notify = (job: Job, state: Progress["state"]) => void;
export const streamType = "application/x-ndjson";

export function streamDecision(run: (notify: Notify) => Promise<Response>) {
  const encoder = new TextEncoder();
  let closed = false;
  const body = new ReadableStream({
    async start(controller) {
      const send = (event: unknown) => {
        if (!closed) controller.enqueue(encoder.encode(JSON.stringify(event) + "\n"));
      };
      const starts = new Map<Job, number>();
      try {
        const response = await run((job, state) => {
          const now = performance.now();
          const start = starts.get(job);
          if (state === "running") starts.set(job, now);
          send({ job, state, ms: start == null ? null : Math.round(now - start) });
        });
        const result = await response.json();
        send(response.ok ? { result } : { error: result.error, status: response.status });
      } catch {
        send({ error: "decision_unavailable", status: 500 });
      } finally {
        if (!closed) controller.close();
      }
    },
    // Dropping the connection must not interrupt journaling or strand dedupe waiters.
    cancel() { closed = true; },
  });
  return new Response(body, { headers: {
    "Content-Type": streamType, "Cache-Control": "private, no-store, no-transform",
    "X-Accel-Buffering": "no",
  } });
}

export async function readDecision(response: Response, ticker: string, update: (p: Progress) => void): Promise<Decision> {
  if (!response.ok || !response.body || !response.headers.get("content-type")?.includes(streamType)) {
    throw Object.assign(new Error("Decision unavailable"), { status: response.status });
  }
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) throw new Error("Decision interrupted");
      buffer += value;
      const lines = buffer.split("\n");
      buffer = lines.pop()!;
      for (const line of lines) {
        const event = JSON.parse(line);
        if (event.error) throw Object.assign(new Error("Decision unavailable"), { status: event.status, code: event.error });
        if (event.result) {
          const d = event.result;
          if (d.ticker !== ticker || !["BUY", "NO_TRADE"].includes(d.decision) || !Array.isArray(d.gates)
            || !d.deepseek || !d.jev) throw new Error("Invalid decision");
          return d;
        }
        if (!Object.hasOwn(jobs, event.job)) throw new Error("Invalid progress");
        update(event);
      }
    }
  } finally {
    await reader.cancel();
  }
}
