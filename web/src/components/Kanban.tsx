import {
  ORDER_STATUSES,
  type DashboardOrder,
  type DashboardView,
  type OrderStatus,
} from "@alegra-free-lunch/shared/api";
import { useNow } from "../hooks";
import { formatNumber, formatTime, shortId, STATUS_LABELS } from "../labels";
import { cardAge } from "../lib/time";
import { EmptyState } from "./EmptyState";
import { Button } from "./ui/button";

/** Tarjetas visibles por columna: con cientos de pedidos el resto se resume en "+N más". */
const CARDS_PER_COLUMN = 6;
/** Entregadas: solo las últimas; el resto es el contador del encabezado y "+N más". */
const DELIVERED_CARDS = 3;

interface KanbanProps {
  data: DashboardView;
  recipeNames: Map<string, string>;
  onStart: () => void;
  /** Abre el historial de Pedidos filtrado en Entregado. */
  onShowDelivered: () => void;
}

function groupByStatus(data: DashboardView): Record<OrderStatus, DashboardOrder[]> {
  const groups = Object.fromEntries(ORDER_STATUSES.map((s) => [s, []])) as unknown as Record<
    OrderStatus,
    DashboardOrder[]
  >;
  for (const order of data.activeOrders) groups[order.status].push(order);
  // Entregadas: las últimas en entregarse, de las que vienen en recentOrders.
  groups.DELIVERED = data.recentOrders
    .filter((o) => o.status === "DELIVERED")
    .sort((a, b) => (b.deliveredAt ?? "").localeCompare(a.deliveredAt ?? ""));
  return groups;
}

function Ticket({ order, now, recipe }: { order: DashboardOrder; now: number; recipe?: string }) {
  return (
    <li
      className="grid animate-enter gap-0.5 rounded-lg border border-gray-200 bg-white p-3 text-sm"
      title={`${order.orderId} · ${formatTime(order.deliveredAt ?? order.updatedAt)}`}
    >
      <strong className="truncate font-medium">{recipe ?? "Sin receta aún"}</strong>
      <span className="text-xs text-gray-500">
        {shortId(order.orderId)} · {cardAge(order, now)}
      </span>
    </li>
  );
}

interface ColumnProps {
  status: OrderStatus;
  /** Total real del estado (ordersByStatus), no solo las tarjetas visibles. */
  count: number;
  orders: DashboardOrder[];
  recipeNames: Map<string, string>;
  now: number;
  onShowDelivered: () => void;
}

function Column({ status, count, orders, recipeNames, now, onShowDelivered }: ColumnProps) {
  const cards = orders.slice(0, status === "DELIVERED" ? DELIVERED_CARDS : CARDS_PER_COLUMN);
  const more = count - cards.length;
  return (
    <section
      className="min-w-0 snap-start rounded-xl bg-gray-100 p-3"
      aria-label={`${STATUS_LABELS[status]}: ${count}`}
    >
      <header className="mb-3 flex min-h-8 items-center justify-between gap-2">
        <h3 className="text-xs font-semibold tracking-wide text-gray-600 uppercase">
          {STATUS_LABELS[status]}
        </h3>
        <span className="rounded-full bg-white px-2 text-sm font-semibold tabular-nums">
          {formatNumber(count)}
        </span>
      </header>
      {cards.length === 0 && <p className="py-2 text-xs text-gray-500">Sin órdenes</p>}
      <ul className="grid gap-2">
        {cards.map((order) => (
          <Ticket
            // La clave incluye el estado: al cambiar de columna la tarjeta entra animada.
            key={`${order.orderId}-${order.status}`}
            order={order}
            now={now}
            {...(order.recipeId
              ? { recipe: recipeNames.get(order.recipeId) ?? order.recipeId }
              : {})}
          />
        ))}
      </ul>
      {more > 0 && status === "DELIVERED" && (
        <Button variant="ghost" onClick={onShowDelivered} className="mt-1 w-full min-h-9 text-xs">
          Ver los {formatNumber(more)} restantes →
        </Button>
      )}
      {more > 0 && status !== "DELIVERED" && (
        <p className="mt-2 text-center text-xs font-medium text-gray-600">
          +{formatNumber(more)} más
        </p>
      )}
    </section>
  );
}

/**
 * Órdenes por columna de estado; con el polling las tarjetas cambian de columna solas. El conteo
 * del encabezado es el total real (ordersByStatus), no solo las tarjetas visibles.
 */
export function Kanban({ data, recipeNames, onStart, onShowDelivered }: KanbanProps) {
  const now = useNow();
  const total = ORDER_STATUSES.reduce((sum, s) => sum + data.ordersByStatus[s], 0);
  if (total === 0) {
    return (
      <EmptyState
        message="Aún no hay pedidos. ¡Pide tu primer lote y míralo avanzar aquí!"
        actionLabel="Pedir platos"
        onAction={onStart}
      />
    );
  }

  const groups = groupByStatus(data);
  return (
    // En celular y tablet las columnas se deslizan: texto y degradado en el borde derecho lo avisan.
    <div className="relative">
      <p className="mb-2 text-xs text-gray-500 xl:hidden" aria-hidden="true">
        Desliza para ver más columnas →
      </p>
      <div
        className="pointer-events-none absolute top-6 right-0 bottom-0 z-10 w-8 bg-gradient-to-l from-white to-transparent xl:hidden"
        aria-hidden="true"
      />
      <div className="grid snap-x snap-mandatory items-start auto-cols-[minmax(11rem,80%)] grid-flow-col gap-3 overflow-x-auto pb-1 sm:auto-cols-[minmax(11rem,45%)] xl:grid-flow-row xl:grid-cols-5 xl:overflow-visible">
        {ORDER_STATUSES.map((status) => (
          <Column
            key={status}
            status={status}
            count={data.ordersByStatus[status]}
            orders={groups[status]}
            recipeNames={recipeNames}
            now={now}
            onShowDelivered={onShowDelivered}
          />
        ))}
      </div>
    </div>
  );
}
