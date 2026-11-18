import type { DashboardKpis } from "@alegra-free-lunch/shared/api";
import { ChefHat, CircleCheckBig, PackageX, ShoppingBasket } from "lucide-react";
import { formatNumber } from "../labels";
import { avgDeliveryLabel } from "../lib/summary";

const TILES = [
  { key: "inProgress", label: "En curso", Icon: ChefHat },
  { key: "delivered", label: "Entregados", Icon: CircleCheckBig },
  { key: "purchasesToday", label: "Compras hoy", Icon: ShoppingBasket },
  { key: "outOfStock", label: "Agotados", Icon: PackageX },
] as const satisfies readonly { key: keyof DashboardKpis; label: string; Icon: unknown }[];

/** KPIs con número grande; los íconos en gris, sin color (el color es solo para estados). */
export function Kpis({ kpis }: { kpis?: DashboardKpis }) {
  return (
    <section className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4" aria-label="Indicadores">
      {TILES.map(({ key, label, Icon }) => (
        <div key={key} className="rounded-2xl border border-gray-200 bg-white p-4 sm:p-6">
          <div className="flex items-center gap-2 text-sm text-gray-600">
            <Icon className="size-4 text-gray-500" aria-hidden="true" />
            {label}
          </div>
          <p className="mt-2 text-3xl font-semibold sm:text-4xl">
            {kpis ? formatNumber(kpis[key]) : "—"}
          </p>
          {key === "delivered" && kpis && (
            <p className="mt-1 text-xs text-gray-600">
              {avgDeliveryLabel(kpis.avgDeliverySeconds)}
            </p>
          )}
        </div>
      ))}
    </section>
  );
}
