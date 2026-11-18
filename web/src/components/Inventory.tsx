import type { DashboardStock } from "@alegra-free-lunch/shared/api";
import { formatNumber, INGREDIENT_LABELS } from "../labels";
import { stockLevel, type StockLevel } from "../lib/stock";
import { cn } from "../lib/utils";
import { StatusBadge } from "./StatusBadge";

/** Escala mínima de las barras: el stock inicial del enunciado (5). */
const MIN_SCALE = 5;

const FILL: Record<StockLevel, string> = {
  ok: "bg-gray-500",
  low: "bg-low-700",
  out: "bg-out-600",
};
/** Solo se etiqueta lo que pide atención: con stock suficiente no hay etiqueta. */
const LABEL: Partial<Record<StockLevel, string>> = { low: "Poco stock", out: "Agotado" };

/** Inventario en barras: neutras con stock; ámbar con poco stock y rojo agotado, con ícono y texto. */
export function Inventory({ inventory }: { inventory: DashboardStock[] }) {
  const scale = Math.max(MIN_SCALE, ...inventory.map((i) => i.quantity));
  return (
    <ul className="grid gap-x-10 gap-y-3 lg:grid-cols-2">
      {inventory.map(({ ingredient, quantity }) => {
        const level = stockLevel(quantity);
        const label = LABEL[level];
        return (
          // Celular: nombre, cantidad y estado arriba, y la barra a todo el ancho debajo.
          // Desde sm, todo en una fila con espacio para "Salsa de tomate".
          <li
            key={ingredient}
            className="grid grid-cols-[minmax(0,1fr)_2rem_6.5rem] items-center gap-x-3 gap-y-1.5 text-sm sm:grid-cols-[8.5rem_minmax(0,1fr)_2rem_6.5rem]"
          >
            <span>{INGREDIENT_LABELS[ingredient]}</span>
            <span
              className="order-last col-span-3 h-2 overflow-hidden rounded-full bg-gray-100 sm:order-none sm:col-span-1"
              aria-hidden="true"
            >
              <span
                className={cn(
                  "block h-full rounded-full transition-[width] duration-500",
                  FILL[level],
                )}
                style={{ width: `${(quantity / scale) * 100}%` }}
              />
            </span>
            <span className="text-right font-semibold tabular-nums">{formatNumber(quantity)}</span>
            <span>{label ? <StatusBadge level={level}>{label}</StatusBadge> : null}</span>
          </li>
        );
      })}
    </ul>
  );
}
