import { cn } from "@/lib/utils";

/** Decorative loading block sized like the content it replaces, so panels
 *  do not jump on first load. The container should carry aria-busy and an
 *  sr-only "Loading…" label (LoadingState does both). The pulse is opacity
 *  only, no shimmer, and it stops under reduced motion. */
function Skeleton({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      aria-hidden="true"
      className={cn("animate-skeleton select-none rounded-md bg-muted motion-reduce:animate-none", className)}
      {...props}
    />
  );
}

export { Skeleton };
