import * as React from "react";
import { cn } from "@/lib/utils";

export interface SectionHeaderProps {
  id?: string;
  title: string;
  description?: React.ReactNode;
  meta?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}

export function SectionHeader({ id, title, description, meta, action, className }: SectionHeaderProps) {
  return (
    <div className={cn("mb-3 flex flex-wrap items-end justify-between gap-x-4 gap-y-2", className)}>
      <div className="min-w-0 space-y-0.5">
        <h2 id={id} className="text-base font-semibold tracking-tight text-foreground sm:text-lg">
          {title}
        </h2>
        {description ? (
          <p className="text-sm leading-5 text-muted-foreground">{description}</p>
        ) : null}
      </div>
      {meta || action ? (
        <div className="flex shrink-0 flex-wrap items-center gap-2 text-caption text-muted-foreground">
          {meta}
          {action}
        </div>
      ) : null}
    </div>
  );
}
