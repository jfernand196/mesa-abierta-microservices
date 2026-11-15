import type { Ingredient } from "@alegra-free-lunch/shared";
import { ORDER_STATUSES, type OrderStatus } from "./projection";

/** Tarjetas del kanban: las activas más antiguas primero, con tope para no crecer sin límite. */
export const ACTIVE_ORDERS_LIMIT = 100;
/** Filas de "últimos pedidos" y "últimas compras"; el historial completo va por cada servicio. */
export const RECENT_LIMIT = 20;
/** "Compras hoy" se cuenta desde la medianoche del gerente, en Colombia. */
export const DASHBOARD_TIME_ZONE = "America/Bogota";

export interface DashboardOrder {
  orderId: string;
  batchId: string | null;
  status: OrderStatus;
  recipeId: string | null;
  createdAt: string;
  updatedAt: string;
  deliveredAt: string | null;
}

export interface DashboardStock {
  ingredient: Ingredient;
  quantity: number;
  stockVersion: number;
  updatedAt: string;
}

export interface DashboardPurchase {
  orderId: string;
  ingredient: Ingredient;
  quantity: number;
  purchasedAt: string;
}

/** Lo que devuelve la lectura de la proyección, antes de calcular los KPIs. */
export interface DashboardSnapshot {
  ordersByStatus: Partial<Record<OrderStatus, number>>;
  purchasesToday: number;
  inventory: DashboardStock[];
  activeOrders: DashboardOrder[];
  recentOrders: DashboardOrder[];
  recentPurchases: DashboardPurchase[];
}

export interface DashboardKpis {
  /** Órdenes sin entregar, en cualquier estado anterior a DELIVERED. */
  inProgress: number;
  delivered: number;
  purchasesToday: number;
  /** Ingredientes con stock en 0. */
  outOfStock: number;
}

/** Respuesta de GET /dashboard: todo lo que muestra la pantalla (PLANNING §6, ADR-06). */
export interface DashboardView extends Omit<
  DashboardSnapshot,
  "ordersByStatus" | "purchasesToday"
> {
  kpis: DashboardKpis;
  /** Siempre con los 5 estados, en el orden del kanban. */
  ordersByStatus: Record<OrderStatus, number>;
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
    },
    ordersByStatus,
    activeOrders: snapshot.activeOrders,
    inventory: snapshot.inventory,
    recentPurchases: snapshot.recentPurchases,
    recentOrders: snapshot.recentOrders,
  };
}
