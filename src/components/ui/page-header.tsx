import * as React from "react";
import { cn } from "@/lib/utils";

export interface PageHeaderProps {
  title: string;
  description?: React.ReactNode;
  meta?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
}

/** One page title block for every screen: same baseline, scale and
 *  spacing so the content column always starts on the same line. */
export function PageHeader({ title, description, meta, actions, className }: PageHeaderProps) {
  return (
    <header
      className={cn(
        "flex flex-col gap-2 pb-1 lg:flex-row lg:flex-wrap lg:items-center lg:justify-between",
        className,
      )}
    >
      <div className="min-w-0 space-y-1.5">
        <h1 className="text-xl font-semibold tracking-tight text-foreground sm:text-3xl">{title}</h1>
        {description ? (
          <p className="max-w-2xl text-sm leading-6 text-muted-foreground">{description}</p>
        ) : null}
        {meta ? <div className="text-caption text-muted-foreground">{meta}</div> : null}
      </div>
      {actions ? (
        <div className="flex min-w-0 flex-col gap-2 sm:items-end">{actions}</div>
      ) : null}
    </header>
  );
}
