import * as React from "react";
import { cn } from "@/lib/utils";

const toneClass = {
  neutral: "text-foreground",
  up: "text-up",
  down: "text-down",
  warn: "text-warn",
} as const;

export interface StatProps {
  label: string;
  value: React.ReactNode;
  hint?: React.ReactNode;
  tone?: keyof typeof toneClass;
  mono?: boolean;
  className?: string;
}

/** Label first in the DOM; the value sits under it in mono tabular
 *  figures unless the caller opts out. */
export function Stat({ label, value, hint, tone = "neutral", mono = true, className }: StatProps) {
  return (
    <div className={cn("min-w-0 space-y-1", className)}>
      <div className="text-caption font-medium text-muted-foreground">{label}</div>
      <div
        className={cn(
          "truncate text-xl font-semibold leading-7 tracking-tight sm:text-2xl",
          mono && "font-mono tnum",
          toneClass[tone],
        )}
      >
        {value}
      </div>
      {hint ? <div className="text-caption leading-4 text-muted-foreground">{hint}</div> : null}
    </div>
  );
}
