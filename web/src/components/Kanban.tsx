import {
  ORDER_STATUSES,
  type DashboardOrder,
  type DashboardView,
  type OrderStatus,
} from "@alegra-free-lunch/shared/api";
import { formatNumber, formatTime, shortId, STATUS_LABELS } from "../labels";
import { EmptyState } from "./EmptyState";

/** Tarjetas visibles por columna; el total de la columna siempre se muestra completo. */
const CARDS_PER_COLUMN = 8;

interface KanbanProps {
  data: DashboardView;
  recipeNames: Map<string, string>;
  onStart: () => void;
}

function groupByStatus(data: DashboardView): Record<OrderStatus, DashboardOrder[]> {
  const groups = Object.fromEntries(ORDER_STATUSES.map((s) => [s, []])) as unknown as Record<
    OrderStatus,
    DashboardOrder[]
  >;
  for (const order of data.activeOrders) groups[order.status].push(order);
  // Entregadas: las más recientes, que vienen en recentOrders.
  groups.DELIVERED = data.recentOrders.filter((o) => o.status === "DELIVERED");
  return groups;
}

/** Órdenes por estado; con el polling las tarjetas cambian de columna solas (PLANNING §6). */
export function Kanban({ data, recipeNames, onStart }: KanbanProps) {
  const total = ORDER_STATUSES.reduce((sum, s) => sum + data.ordersByStatus[s], 0);
  if (total === 0) {
    return (
      <EmptyState
        message="Aún no hay pedidos. Pide tu primer lote y míralo avanzar aquí."
        actionLabel="Pedir platos"
        onAction={onStart}
      />
    );
  }

  const groups = groupByStatus(data);
  return (
    <div className="kanban">
      {ORDER_STATUSES.map((status) => {
        const cards = groups[status];
        const hidden = data.ordersByStatus[status] - Math.min(cards.length, CARDS_PER_COLUMN);
        return (
          <section key={status} className="column" aria-label={STATUS_LABELS[status]}>
            <header>
              <h3>{STATUS_LABELS[status]}</h3>
              <span className="count">{formatNumber(data.ordersByStatus[status])}</span>
            </header>
            <ul>
              {cards.slice(0, CARDS_PER_COLUMN).map((order) => (
                <li
                  key={`${order.orderId}-${order.status}`}
                  className="ticket"
                  title={order.orderId}
                >
                  <strong>
                    {order.recipeId
                      ? (recipeNames.get(order.recipeId) ?? order.recipeId)
                      : "Sin receta aún"}
                  </strong>
                  <span>
                    {shortId(order.orderId)} · {formatTime(order.deliveredAt ?? order.updatedAt)}
                  </span>
                </li>
              ))}
            </ul>
            {hidden > 0 && <p className="more">y {formatNumber(hidden)} más</p>}
          </section>
        );
      })}
    </div>
  );
}
