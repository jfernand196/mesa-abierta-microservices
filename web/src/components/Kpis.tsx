import type { DashboardKpis } from "@alegra-free-lunch/shared/api";
import { formatNumber } from "../labels";

const TILES: { key: keyof DashboardKpis; label: string }[] = [
  { key: "inProgress", label: "En preparación" },
  { key: "delivered", label: "Entregados" },
  { key: "purchasesToday", label: "Compras hoy" },
  { key: "outOfStock", label: "Ingredientes agotados" },
];

export function Kpis({ kpis }: { kpis?: DashboardKpis }) {
  return (
    <section className="kpis" aria-label="Indicadores">
      {TILES.map(({ key, label }) => (
        <div key={key} className="card kpi">
          <span className="kpi-label">{label}</span>
          <span className="kpi-value">{kpis ? formatNumber(kpis[key]) : "—"}</span>
        </div>
      ))}
    </section>
  );
}
