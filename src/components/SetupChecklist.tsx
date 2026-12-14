"use client";

import { Check, CircleDashed, TriangleAlert } from "lucide-react";
import type { StatusResponse } from "@/lib/client";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "./ui/card";
import { Badge } from "./ui/badge";

type Item = {
  label: string;
  ok: boolean | undefined;
  /** What to do about it, and whose move it is. Shown only when not ready. */
  hint: string;
  /** Only the step the visitor can actually take gets a link. */
  action?: { href: string; label: string };
};

/** Public setup status in plain language — no env-var names, no secret
 *  values. Steps run in the order they unblock each other: sign-in has
 *  to exist before anyone can connect, and the AI votes matter once
 *  there is an account to look at. Tri-state throughout: while status
 *  is loading every row says "Checking…", never a false "missing". */
export function SetupChecklist({
  status,
  statusError,
}: {
  status: StatusResponse | undefined;
  /** Status query failed with no data: rows say Unknown, not Checking. */
  statusError?: unknown;
}) {
  const signInReady = status ? status.configured.etoro_client && status.configured.app_secret : undefined;
  const items: Item[] = [
    {
      label: "eToro sign-in",
      ok: signInReady,
      hint: "The site owner still has to finish the eToro app setup. Sign-in cannot start until then.",
    },
    {
      label: "eToro connected",
      ok: status?.connected,
      hint: "Not connected yet. Sign in to see your Real account · read-only, with Demo account · optional in the toggle.",
      action:
        signInReady && status && !status.connected
          ? { href: "/login?returnTo=%2Fportfolio", label: "Sign in with eToro" }
          : undefined,
    },
    {
      label: "DeepSeek, AI vote 1",
      ok: status?.configured.deepseek,
      hint: "Not set up yet. Without this vote, decisions come back NO_TRADE.",
    },
    {
      label: "Jev, AI vote 2 (probability)",
      ok: status?.configured.jev_openrouter,
      hint: "Not set up yet. Without this vote, decisions come back NO_TRADE.",
    },
  ];
  const readyCount = items.filter((it) => it.ok === true).length;
  const checking = items.some((it) => it.ok === undefined);
  const next = items.find((it) => it.ok === false);
  return (
    <Card id="setup">
      <CardHeader>
        <CardTitle>Setup checklist</CardTitle>
        <CardDescription>
          {checking && statusError
            ? "Setup status could not be loaded, so readiness is unknown. Secret values are never shown."
            : checking
              ? "Checking what is ready. Secret values are never shown."
              : next
                ? `${readyCount} of ${items.length} ready. Next step: ${next.label}. Secret values are never shown.`
                : "Everything is ready. Secret values are never shown."}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {checking ? (
          <div aria-hidden="true" className="h-2 w-full rounded-full bg-secondary/50" />
        ) : (
          <div
            className="h-2 w-full overflow-hidden rounded-full bg-secondary"
            role="progressbar"
            aria-label="Setup progress"
            aria-valuemin={0}
            aria-valuemax={items.length}
            aria-valuenow={readyCount}
            aria-valuetext={`${readyCount} of ${items.length} ready`}
          >
            <div
              className="h-full w-full origin-left rounded-full bg-up transition-transform duration-200 ease-out motion-reduce:transition-none"
              style={{ transform: `scaleX(${items.length > 0 ? readyCount / items.length : 0})` }}
            />
          </div>
        )}
        <ol className="divide-y">
          {items.map((it, i) => (
            <li key={it.label} className="flex items-start gap-3 py-3 first:pt-0 last:pb-0">
              <span
                aria-hidden="true"
                className="tnum mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full border border-border-strong text-xs font-medium text-muted-foreground"
              >
                {i + 1}
              </span>
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <strong className="font-medium">{it.label}</strong>
                  {it === next && <Badge variant="warn">Next step</Badge>}
                </p>
                {it.ok === false && <p className="mt-1 max-w-prose leading-6 text-muted-foreground">{it.hint}</p>}
                {it.ok === false && it.action && (
                  <a
                    href={it.action.href}
                    className="-ml-1 mt-0.5 inline-flex min-h-11 items-center rounded px-1 font-medium underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {it.action.label}
                  </a>
                )}
              </div>
              <span className="mt-0.5 flex shrink-0 items-center gap-1.5 text-data font-medium">
                {it.ok === undefined ? (
                  <>
                    <CircleDashed className="size-4 text-muted-foreground" aria-hidden="true" />
                    <span className="text-muted-foreground">{statusError ? "Unknown" : "Checking…"}</span>
                  </>
                ) : it.ok ? (
                  <>
                    <Check className="size-4 text-up" aria-hidden="true" />
                    <span className="text-up">Ready</span>
                  </>
                ) : (
                  <>
                    <TriangleAlert className="size-4 text-warn" aria-hidden="true" />
                    <span className="text-warn">Not ready</span>
                  </>
                )}
              </span>
            </li>
          ))}
        </ol>
      </CardContent>
    </Card>
  );
}
