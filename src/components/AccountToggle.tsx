"use client";

import { useUi, type Account } from "@/lib/store";
import { Button } from "./ui/button";

/** Demo/Real segmented toggle. Visible on the dashboard when connected so the
 *  viewed account is never ambiguous; choice persists in localStorage. */
export function AccountToggle() {
  const account = useUi((s) => s.account);
  const setAccount = useUi((s) => s.setAccount);
  return (
    <div className="flex rounded-md border" role="group" aria-label="eToro account to view">
      {(["demo", "real"] as Account[]).map((a) => (
        <Button
          key={a}
          size="sm"
          aria-pressed={account === a}
          variant={account === a ? "default" : "ghost"}
          onClick={() => setAccount(a)}
          className="min-h-11 min-w-11 rounded-none first:rounded-l-md last:rounded-r-md"
        >
          {a === "demo" ? "Demo" : "Real"}
        </Button>
      ))}
    </div>
  );
}

