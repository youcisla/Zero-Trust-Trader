import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

/**
 * Status label. Semantic variants carry a tinted fill, a matching border
 * and text that passes AA on that tint in both themes, so meaning never
 * rides on colour alone: the word inside still has to say what it means.
 * Numbers inside stay tabular.
 */
const badgeVariants = cva(
  "tnum inline-flex min-h-6 items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium leading-4 [&_svg]:size-3 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "border-transparent bg-primary text-primary-foreground",
        secondary: "border-transparent bg-secondary text-secondary-foreground",
        outline: "border-input text-foreground",
        up: "border-up/35 bg-up/10 text-up",
        down: "border-down/35 bg-down/10 text-down",
        warn: "border-warn/35 bg-warn/10 text-warn",
        info: "border-info/35 bg-info/10 text-info",
        destructive: "border-destructive/35 bg-destructive/10 text-destructive",
      },
    },
    defaultVariants: { variant: "default" },
  },
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

function Badge({ className, variant, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}

export { Badge, badgeVariants };
