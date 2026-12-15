import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

/**
 * One primary action per view; everything else looks secondary.
 * Every size is at least 44px tall (WCAG 2.2 target size); `sm` only
 * tightens padding and type, it never shrinks the target. Focus is a 2px ring offset from the control so it
 * stays visible on any surface. Press feedback is a 1px settle, removed
 * under reduced motion.
 */
const buttonVariants = cva(
  "inline-flex shrink-0 touch-manipulation select-none items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium leading-none tracking-[-0.01em] transition-[background-color,color,border-color,box-shadow,transform] duration-150 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background active:translate-y-px disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transition-none motion-reduce:active:translate-y-0 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "bg-primary [color:var(--primary-foreground)] shadow-card hover:bg-primary/90",
        secondary: "bg-secondary [color:var(--secondary-foreground)] hover:bg-secondary/80",
        outline: "border border-input bg-transparent [color:var(--foreground)] hover:bg-secondary",
        ghost: "[color:var(--foreground)] hover:bg-secondary",
        destructive: "bg-destructive [color:var(--destructive-foreground)] shadow-card hover:bg-destructive/90",
        link: "[color:var(--accent)] underline underline-offset-4 hover:no-underline",
      },
      size: {
        default: "h-11 px-4",
        sm: "h-11 rounded-md px-3 text-data",
        lg: "h-12 rounded-md px-6 text-base",
        icon: "size-11",
        "icon-sm": "size-11",
      },
    },
    defaultVariants: { variant: "default", size: "default" },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, type, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";
    return (
      <Comp
        className={cn(buttonVariants({ variant, size, className }))}
        ref={ref}
        type={asChild ? undefined : (type ?? "button")}
        {...props}
      />
    );
  },
);
Button.displayName = "Button";

export { Button, buttonVariants };
