import type { ReactNode } from "react";
import { TriangleAlert } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "./button";
import { Skeleton } from "./skeleton";

/** Empty state: what will appear here, why it is empty, and the one action
 *  that fills it. Never used to hide an error — that is ErrorBanner. */
export function EmptyState({
  title,
  children,
  action,
  className,
}: {
  title: string;
  children?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("rounded-lg border border-dashed p-4 text-sm", className)}>
      <p className="font-medium">{title}</p>
      {children && <div className="mt-1 text-muted-foreground">{children}</div>}
      {action && <div className="mt-3">{action}</div>}
    </div>
  );
}

/** Loading state: skeleton blocks sized like the content they replace,
 *  with one sr-only label so assistive tech hears "loading" once, not a
 *  row of empty boxes. Pass children for panel-shaped skeletons. */
export function LoadingState({
  label,
  children,
  className,
}: {
  label: string;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <div aria-busy="true" className={cn("space-y-2", className)}>
      <span className="sr-only">{label}</span>
      {children ?? (
        <>
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-5/6" />
          <Skeleton className="h-4 w-2/3" />
        </>
      )}
    </div>
  );
}

/** Error banner: plain-language what happened + a retry where a refetch
 *  exists. Stale data, when the panel has any, stays visible beneath it. */
export function ErrorBanner({
  message,
  onRetry,
  retryLabel = "Try again",
  className,
}: {
  message: ReactNode;
  onRetry?: () => void;
  retryLabel?: string;
  className?: string;
}) {
  return (
    <div
      role="alert"
      className={cn("flex flex-wrap items-start gap-3 rounded-lg border border-destructive/40 p-3 text-sm", className)}
    >
      <TriangleAlert className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden="true" />
      <p className="min-w-0 flex-1">{message}</p>
      {onRetry && (
        <Button type="button" variant="outline" size="sm" className="min-h-11" onClick={onRetry}>
          {retryLabel}
        </Button>
      )}
    </div>
  );
}
