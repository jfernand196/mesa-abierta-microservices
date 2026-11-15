import { CircleCheck, CircleX, TriangleAlert } from "lucide-react";
import type { StockLevel } from "../lib/stock";
import { cn } from "../lib/utils";

/** Único lugar con color de estado: siempre ícono + texto, nunca solo color. */
const STYLES: Record<StockLevel, { className: string; Icon: typeof CircleCheck }> = {
  ok: { className: "bg-ok-50 text-ok-700", Icon: CircleCheck },
  low: { className: "bg-low-50 text-low-800", Icon: TriangleAlert },
  out: { className: "bg-out-50 text-out-700", Icon: CircleX },
};

export function StatusBadge({ level, children }: { level: StockLevel; children: string }) {
  const { className, Icon } = STYLES[level];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap",
        className,
      )}
    >
      <Icon className="size-3.5" aria-hidden="true" />
      {children}
    </span>
  );
}
