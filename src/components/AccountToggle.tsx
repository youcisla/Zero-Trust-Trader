"use client";

import { useUi, type Account } from "@/lib/store";
import { Button } from "./ui/button";

/** Real/Demo segmented toggle — Real first, the default on connection;
 *  Demo is the optional view. Visible when connected so the viewed
 *  account is never ambiguous; choice persists in localStorage.
 *  The selected segment is marked three ways (filled surface, semibold
 *  label, accent dot) so it never rests on colour alone. */
export function AccountToggle() {
  const account = useUi((s) => s.account);
  const setAccount = useUi((s) => s.setAccount);
  return (
    <div
      role="group" aria-label="eToro account to view"
      className="inline-flex items-center gap-1 rounded-lg border bg-muted/60 p-1"
    >
      {(["real", "demo"] as Account[]).map((a) => {
        const selected = account === a;
        return (
          <Button
            key={a}
            size="sm"
            aria-pressed={selected}
            variant={selected ? "default" : "ghost"}
            onClick={() => setAccount(a)}
            className={`min-h-11 min-w-11 rounded-md px-4 text-sm focus-visible:relative focus-visible:z-10 ${
              selected
                ? "font-semibold shadow-sm"
                : "font-medium text-muted-foreground hover:text-foreground"
            }`}
          >
            <span
              aria-hidden="true"
              className={`size-1.5 shrink-0 rounded-full ${selected ? "bg-accent" : "bg-muted-foreground/50"}`}
            />
            {a === "real" ? "Real" : "Demo · optional"}
          </Button>
        );
      })}
    </div>
  );
}
