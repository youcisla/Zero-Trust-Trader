import { cn } from "@/lib/utils";

/** Decorative loading block sized like the content it replaces, so panels
 *  do not jump on first load. The container should carry aria-busy and an
 *  sr-only "Loading…" label. Pulse stops under reduced motion. */
function Skeleton({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      aria-hidden="true"
      className={cn("animate-pulse rounded-md bg-muted motion-reduce:animate-none", className)}
      {...props}
    />
  );
}

export { Skeleton };
