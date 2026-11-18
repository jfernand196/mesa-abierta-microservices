import type { DashboardOrder } from "@alegra-free-lunch/shared/api";

/** Duración corta para tarjetas: "7 s", "3 min", "1 h 5 min". Nunca negativa. */
export function formatDuration(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const rest = minutes % 60;
  return rest === 0 ? `${Math.floor(minutes / 60)} h` : `${Math.floor(minutes / 60)} h ${rest} min`;
}

/**
 * Edad de una tarjeta del kanban: las activas, desde su último cambio de estado ("hace 12 s");
 * las entregadas, lo que tardó el plato desde que se pidió ("listo en 7 s").
 */
export function cardAge(
  order: Pick<DashboardOrder, "status" | "createdAt" | "updatedAt" | "deliveredAt">,
  now: number,
): string {
  if (order.status === "DELIVERED" && order.deliveredAt) {
    return `listo en ${formatDuration(Date.parse(order.deliveredAt) - Date.parse(order.createdAt))}`;
  }
  return `hace ${formatDuration(now - Date.parse(order.updatedAt))}`;
}
