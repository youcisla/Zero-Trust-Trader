"use client";

import { Check, CircleDashed, TriangleAlert } from "lucide-react";
import type { StatusResponse } from "@/lib/client";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "./ui/card";

/** Public setup status in plain language — no env-var names, no secret values.
 *  Tri-state: while status is loading every row says "Checking…", never a
 *  false "missing". */
export function SetupChecklist({ status }: { status: StatusResponse | undefined }) {
  const items: { label: string; ok: boolean | undefined; hint: string }[] = [
    {
      label: "eToro sign-in",
      ok: status ? status.configured.etoro_client && status.configured.app_secret : undefined,
      hint: "Not configured yet — the site owner needs to finish the eToro app setup before sign-in can start.",
    },
    {
      label: "DeepSeek — main AI (Free)",
      ok: status?.configured.deepseek,
      hint: "Not configured — AI decisions will say NO_TRADE until it is set up.",
    },
    {
      label: "Jev — Premium probability vote",
      ok: status?.configured.jev_openrouter,
      hint: "Not configured — AI decisions will say NO_TRADE until it is set up.",
    },
    {
      label: "eToro connected",
      ok: status?.connected,
      hint: "Not connected yet — use Sign in with eToro at the top of the page.",
    },
  ];
  return (
    <Card id="setup">
      <CardHeader>
        <CardTitle>Setup checklist</CardTitle>
        <CardDescription>What is ready, and what is still missing. Secret values are never shown.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-2 text-sm">
        {items.map((it) => (
          <div key={it.label} className="flex items-start gap-2">
            {it.ok === undefined ? (
              <CircleDashed className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-label="checking" />
            ) : it.ok ? (
              <Check className="mt-0.5 size-4 shrink-0 text-up" aria-label="ready" />
            ) : (
              <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warn" aria-label="not ready" />
            )}
            <span>
              <strong>{it.label}</strong> —{" "}
              {it.ok === undefined ? "Checking…" : it.ok ? "Ready" : it.hint}
            </span>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
