import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";
import { cn } from "../../lib/utils";

/**
 * Botones con Tailwind (el layout no usa shadcn). `primary` es solo para "Pedir platos": una
 * sola acción principal por pantalla.
 */
const buttonVariants = cva(
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-4 text-sm font-medium whitespace-nowrap transition-colors disabled:cursor-not-allowed disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0 focus-ring",
  {
    variants: {
      variant: {
        primary: "bg-brand-700 font-semibold text-white hover:bg-brand-800",
        secondary: "border border-gray-200 bg-white text-gray-900 hover:bg-gray-100",
        outline: "border border-gray-300 bg-transparent text-gray-900 hover:bg-gray-50",
        ghost: "text-gray-600 hover:bg-gray-100 hover:text-gray-900",
      },
    },
    defaultVariants: { variant: "secondary" },
  },
);

export function Button({
  className,
  variant,
  type = "button",
  ...props
}: ComponentProps<"button"> & VariantProps<typeof buttonVariants>) {
  return <button type={type} className={cn(buttonVariants({ variant }), className)} {...props} />;
}
