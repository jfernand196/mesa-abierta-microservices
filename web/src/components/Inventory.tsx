import type { DashboardStock } from "@alegra-free-lunch/shared/api";
import { formatNumber, INGREDIENT_LABELS } from "../labels";

/** Escala mínima de las barras: el stock inicial del enunciado (5). */
const MIN_SCALE = 5;

/** Inventario en barras; verde con stock y rojo agotado, siempre con ícono y texto (no solo color). */
export function Inventory({ inventory }: { inventory: DashboardStock[] }) {
  const scale = Math.max(MIN_SCALE, ...inventory.map((i) => i.quantity));
  return (
    <ul className="inventory">
      {inventory.map(({ ingredient, quantity }) => {
        const out = quantity === 0;
        return (
          <li key={ingredient}>
            <span className="name">{INGREDIENT_LABELS[ingredient]}</span>
            <span className="bar" aria-hidden="true">
              <span
                className={out ? "fill out" : "fill ok"}
                style={{ width: `${(quantity / scale) * 100}%` }}
              />
            </span>
            <span className="qty">{formatNumber(quantity)}</span>
            <span className={out ? "badge out" : "badge ok"}>
              <span aria-hidden="true">{out ? "✕" : "✓"}</span> {out ? "Agotado" : "Con stock"}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
