import {
  ORDER_STATUSES,
  type Order,
  type OrderStatus,
  type Purchase,
} from "@alegra-free-lunch/shared/api";
import { formatNumber } from "../labels";
import { formatDuration } from "./time";

const count = (n: number, singular: string, plural: string) =>
  `${formatNumber(n)} ${n === 1 ? singular : plural}`;

/** Lo que tardó una orden entregada, en ms; `null` si aún no se entrega. */
export function deliveryMs(order: Pick<Order, "createdAt" | "deliveredAt">): number | null {
  if (!order.deliveredAt) return null;
  return Math.max(0, Date.parse(order.deliveredAt) - Date.parse(order.createdAt));
}

/** Resumen de las órdenes visibles: "N pedidos · N entregados · tiempo promedio X s". */
export function ordersSummary(orders: readonly Order[]): string {
  const times = orders.flatMap((o) => deliveryMs(o) ?? []);
  const parts = [
    count(orders.length, "pedido", "pedidos"),
    count(times.length, "entregado", "entregados"),
  ];
  if (times.length > 0) {
    parts.push(
      `tiempo promedio ${formatDuration(times.reduce((a, b) => a + b, 0) / times.length)}`,
    );
  }
  return parts.join(" · ");
}

/** Resumen de los intentos visibles: "N intentos · N exitosos · N sin venta · N unidades compradas". */
export function purchasesSummary(purchases: readonly Purchase[]): string {
  const ok = purchases.filter((p) => p.quantitySold > 0).length;
  const units = purchases.reduce((sum, p) => sum + p.quantitySold, 0);
  return [
    count(purchases.length, "intento", "intentos"),
    count(ok, "exitoso", "exitosos"),
    `${formatNumber(purchases.length - ok)} sin venta`,
    count(units, "unidad comprada", "unidades compradas"),
  ].join(" · ");
}

/** Total real de órdenes: la suma de todos los estados del tablero. */
export const totalOrders = (byStatus: Record<OrderStatus, number>): number =>
  ORDER_STATUSES.reduce((sum, status) => sum + byStatus[status], 0);

/** Aviso cuando el historial trae menos pedidos de los que existen (el servidor da los últimos 100). */
export function ordersTruncationNote(
  loaded: number,
  total: number | undefined,
): string | undefined {
  if (total === undefined || total <= loaded) return undefined;
  return `Mostrando los últimos ${formatNumber(loaded)} de ${formatNumber(total)} pedidos`;
}

/** Línea bajo "Entregados": lo que tarda en promedio un plato desde que se pide. */
export function avgDeliveryLabel(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined) return "sin entregas aún";
  return `en ${formatDuration(seconds * 1000)} promedio`;
}
