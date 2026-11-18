import {
  ORDER_STATUSES,
  type DashboardOrder,
  type DashboardPurchase,
  type DashboardStock,
  type DashboardKpis,
  type DashboardView,
  type OrderStatus,
} from "@alegra-free-lunch/shared";

// Respuesta de GET /dashboard: contrato de la API en shared.
export type { DashboardKpis, DashboardOrder, DashboardPurchase, DashboardStock, DashboardView };

/** Tarjetas del kanban: las activas más antiguas primero, con tope para no crecer sin límite. */
export const ACTIVE_ORDERS_LIMIT = 100;
/** Filas de "últimos pedidos" y "últimas compras"; el historial completo va por cada servicio. */
export const RECENT_LIMIT = 20;
/** "Compras hoy" se cuenta desde la medianoche del gerente, en Colombia. */
export const DASHBOARD_TIME_ZONE = "America/Bogota";

/** Lo que devuelve la lectura de la proyección, antes de calcular los KPIs. */
export interface DashboardSnapshot {
  ordersByStatus: Partial<Record<OrderStatus, number>>;
  purchasesToday: number;
  avgDeliverySeconds: number | null;
  inventory: DashboardStock[];
  activeOrders: DashboardOrder[];
  recentOrders: DashboardOrder[];
  recentPurchases: DashboardPurchase[];
}

export function buildDashboardView(snapshot: DashboardSnapshot): DashboardView {
  const ordersByStatus = Object.fromEntries(
    ORDER_STATUSES.map((status) => [status, snapshot.ordersByStatus[status] ?? 0]),
  ) as Record<OrderStatus, number>;
  const total = ORDER_STATUSES.reduce((sum, status) => sum + ordersByStatus[status], 0);

  return {
    kpis: {
      inProgress: total - ordersByStatus.DELIVERED,
      delivered: ordersByStatus.DELIVERED,
      purchasesToday: snapshot.purchasesToday,
      outOfStock: snapshot.inventory.filter((item) => item.quantity === 0).length,
      avgDeliverySeconds: snapshot.avgDeliverySeconds,
    },
    ordersByStatus,
    activeOrders: snapshot.activeOrders,
    inventory: snapshot.inventory,
    recentPurchases: snapshot.recentPurchases,
    recentOrders: snapshot.recentOrders,
  };
}
