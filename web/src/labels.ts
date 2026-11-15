import type { Ingredient, OrderStatus } from "@alegra-free-lunch/shared/api";

/** Estados como las comandas de Alegra POS (PLANNING §3.4), sin nada técnico a la vista. */
export const STATUS_LABELS: Record<OrderStatus, string> = {
  PENDING: "Por iniciar",
  WAITING_INGREDIENTS: "Esperando ingredientes",
  BUYING: "Comprando en la plaza",
  PREPARING: "Preparando",
  DELIVERED: "Entregado",
};

export const INGREDIENT_LABELS: Record<Ingredient, string> = {
  tomato: "Tomate",
  lemon: "Limón",
  potato: "Papa",
  rice: "Arroz",
  ketchup: "Salsa de tomate",
  lettuce: "Lechuga",
  onion: "Cebolla",
  cheese: "Queso",
  meat: "Carne",
  chicken: "Pollo",
};

const timeFormat = new Intl.DateTimeFormat("es-CO", {
  timeZone: "America/Bogota",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});
const dateTimeFormat = new Intl.DateTimeFormat("es-CO", {
  timeZone: "America/Bogota",
  dateStyle: "short",
  timeStyle: "medium",
});

export const formatTime = (iso: string) => timeFormat.format(new Date(iso));
export const formatDateTime = (iso: string | null) =>
  iso ? dateTimeFormat.format(new Date(iso)) : "—";
export const formatNumber = (value: number) => value.toLocaleString("es-CO");

/** Id corto para mostrar a una persona; el completo va en el CSV y en el `title`. */
export const shortId = (id: string) => `#${id.slice(0, 6)}`;
