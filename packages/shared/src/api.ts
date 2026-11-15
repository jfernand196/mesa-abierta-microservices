// Contrato HTTP de la API (PLANNING §3.2): lo que responden los endpoints, compartido por los
// servicios y por el dashboard web. Solo tipos y constantes, sin dependencias de Node: el
// navegador lo importa desde `@alegra-free-lunch/shared/api`.
import type { Ingredient, IngredientQuantity } from "./ingredients";

export type { Ingredient, IngredientQuantity };

/** Estados en el orden en que avanza una orden (PLANNING §3.4): ninguna proyección retrocede. */
export const ORDER_STATUSES = [
  "PENDING",
  "WAITING_INGREDIENTS",
  "BUYING",
  "PREPARING",
  "DELIVERED",
] as const;

export type OrderStatus = (typeof ORDER_STATUSES)[number];

/** Máximo de platos por `POST /orders`. */
export const MAX_BATCH_QUANTITY = 500;

/** `POST /orders` → 202. */
export interface CreateOrdersResponse {
  batchId: string;
  quantity: number;
  orderIds: string[];
}

/** Una orden de `GET /orders`. */
export interface Order {
  id: string;
  batchId: string;
  status: OrderStatus;
  recipeId: string | null;
  createdAt: string;
  updatedAt: string;
  deliveredAt: string | null;
}

/** Un intento de compra de `GET /purchases` (incluidos los de `quantitySold = 0`). */
export interface Purchase {
  id: number;
  orderId: string;
  ingredient: Ingredient;
  requested: number;
  quantitySold: number;
  attempt: number;
  createdAt: string;
}

/** Una receta de `GET /recipes` (PLANNING §2). */
export interface Recipe {
  id: string;
  name: string;
  ingredients: IngredientQuantity[];
}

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

/** Una compra lograda (`ingredients.purchased`). */
export interface DashboardPurchase {
  orderId: string;
  ingredient: Ingredient;
  quantity: number;
  purchasedAt: string;
}

export interface DashboardKpis {
  /** Órdenes sin entregar, en cualquier estado anterior a DELIVERED. */
  inProgress: number;
  delivered: number;
  purchasesToday: number;
  /** Ingredientes con stock en 0. */
  outOfStock: number;
}

/** `GET /dashboard`: todo lo que muestra la pantalla (PLANNING §6, ADR-06 y ADR-10). */
export interface DashboardView {
  kpis: DashboardKpis;
  /** Siempre con los 5 estados, en el orden del kanban. */
  ordersByStatus: Record<OrderStatus, number>;
  /** Sin entregar, las más antiguas primero (máximo 100). */
  activeOrders: DashboardOrder[];
  inventory: DashboardStock[];
  recentPurchases: DashboardPurchase[];
  /** Las más recientes primero, en cualquier estado (máximo 20). */
  recentOrders: DashboardOrder[];
}

/** `GET /dashboard/orders/summary?from&to`: resumen de las órdenes creadas en el rango. */
export interface OrdersSummary {
  /** Inicio del rango (inclusive), ISO 8601 UTC. */
  from: string;
  /** Fin del rango (exclusivo), ISO 8601 UTC. */
  to: string;
  total: number;
  /** Siempre con los 5 estados. */
  byStatus: Record<OrderStatus, number>;
  /** Platos por receta asignada, de la más pedida a la menos. */
  byRecipe: { recipeId: string; count: number }[];
  /** Promedio entre la creación y la entrega de las entregadas; `null` si no hay. */
  avgDeliverySeconds: number | null;
}
