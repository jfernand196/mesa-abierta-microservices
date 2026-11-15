import type { ReactNode } from "react";
import { cn } from "../lib/utils";

interface CardProps {
  title?: string;
  className?: string;
  children: ReactNode;
}

/** Tarjeta con mucho aire: la unidad de la pantalla. */
export function Card({ title, className, children }: CardProps) {
  return (
    <section
      className={cn("min-w-0 rounded-2xl border border-gray-200 bg-white p-5 sm:p-6", className)}
      aria-label={title}
    >
      {title && <h2 className="mb-4 text-base font-semibold">{title}</h2>}
      {children}
    </section>
  );
}
