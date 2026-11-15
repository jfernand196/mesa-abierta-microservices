import {
  MAX_BATCH_QUANTITY,
  type AskRequest,
  type AskResponse,
  type ConfirmDraftResponse,
  type CreateOrdersResponse,
  type DashboardView,
  type Order,
  type Purchase,
  type Recipe,
} from "@alegra-free-lunch/shared/api";

/** Base de la API, fijada en el build (`VITE_API_URL`); en desarrollo, el proxy `/api`. */
const BASE_URL = (import.meta.env.VITE_API_URL ?? "/api").replace(/\/$/, "");

/** Error de la API con el mensaje en español del formato común (PLANNING §3.2). */
export class ApiError extends Error {}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${BASE_URL}${path}`, init);
  } catch {
    throw new ApiError("No hay conexión con el servidor. Reintentando…");
  }
  const body = (await response.json().catch(() => null)) as unknown;
  if (!response.ok) {
    const message = (body as { error?: { message?: string } } | null)?.error?.message;
    throw new ApiError(message ?? "Algo salió mal. Intenta de nuevo.");
  }
  return body as T;
}

/** Entero de 1 a 500 (el límite de `POST /orders`); `null` si el texto no lo es. */
export function parseQuantity(raw: string): number | null {
  if (!/^\d+$/.test(raw.trim())) return null;
  const quantity = Number(raw);
  return quantity >= 1 && quantity <= MAX_BATCH_QUANTITY ? quantity : null;
}

/** Los historiales traen lo más reciente que permite cada endpoint (máximo 100). */
const HISTORY_LIMIT = 100;

export const api = {
  dashboard: () => request<DashboardView>("/dashboard"),
  createOrders: (quantity: number) =>
    request<CreateOrdersResponse>("/orders", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ quantity }),
    }),
  orders: async () => (await request<{ orders: Order[] }>(`/orders?limit=${HISTORY_LIMIT}`)).orders,
  purchases: async () =>
    (await request<{ purchases: Purchase[] }>(`/purchases?limit=${HISTORY_LIMIT}`)).purchases,
  recipes: async () => (await request<{ recipes: Recipe[] }>("/recipes")).recipes,
  ask: (body: AskRequest) =>
    request<AskResponse>("/ai/ask", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  confirmDraft: (id: string) =>
    request<ConfirmDraftResponse>(`/ai/drafts/${encodeURIComponent(id)}/confirm`, {
      method: "POST",
    }),
};
