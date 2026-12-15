import * as React from "react";
import { cn } from "@/lib/utils";

const toneClass = {
  neutral: "border-border-strong bg-surface-sunken text-muted-foreground",
  accent: "border-accent/40 bg-accent/10 text-accent",
  up: "border-up/40 bg-up/10 text-up",
  down: "border-down/40 bg-down/10 text-down",
  warn: "border-warn/40 bg-warn/10 text-warn",
  info: "border-info/40 bg-info/10 text-info",
} as const;

export interface StatusPillProps extends React.HTMLAttributes<HTMLSpanElement> {
  tone?: keyof typeof toneClass;
}

export function StatusPill({ tone = "neutral", className, children, ...props }: StatusPillProps) {
  return (
    <span
      className={cn(
        "tnum inline-flex min-h-6 items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium leading-4",
        toneClass[tone],
        className,
      )}
      {...props}
    >
      {children}
    </span>
  );
}
