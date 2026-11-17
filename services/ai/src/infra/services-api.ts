import {
  isIngredient,
  ORDER_STATUSES,
  type CreateOrdersResponse,
  type DashboardStock,
  type OrdersSummary,
  type Purchase,
  type Recipe,
} from "@alegra-free-lunch/shared";

/** Tiempo máximo de cada llamada a otro servicio: el agente tiene ~24 s en total. */
const REQUEST_TIMEOUT_MS = 5_000;

/** Lo único que el agente usa de `POST /orders`: el lote creado. */
export type CreatedBatch = Pick<CreateOrdersResponse, "batchId">;

export class ServiceApiError extends Error {}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function listOf<T>(body: unknown, key: string, isItem: (item: unknown) => item is T): T[] {
  const list = isRecord(body) ? body[key] : undefined;
  if (!Array.isArray(list) || !list.every(isItem)) {
    throw new ServiceApiError(`Respuesta inesperada: falta la lista ${key}`);
  }
  return list;
}

const isStock = (v: unknown): v is DashboardStock =>
  isRecord(v) &&
  typeof v.ingredient === "string" &&
  isIngredient(v.ingredient) &&
  typeof v.quantity === "number";

const isPurchase = (v: unknown): v is Purchase =>
  isRecord(v) &&
  typeof v.ingredient === "string" &&
  typeof v.quantitySold === "number" &&
  typeof v.requested === "number" &&
  typeof v.createdAt === "string";

const isRecipe = (v: unknown): v is Recipe =>
  isRecord(v) &&
  typeof v.id === "string" &&
  typeof v.name === "string" &&
  Array.isArray(v.ingredients);

const isSummary = (v: unknown): v is OrdersSummary =>
  isRecord(v) &&
  typeof v.total === "number" &&
  isRecord(v.byStatus) &&
  ORDER_STATUSES.every((s) => typeof (v.byStatus as Record<string, unknown>)[s] === "number") &&
  Array.isArray(v.byRecipe);

/**
 * Cliente de las APIs HTTP de los otros servicios (ADR-14): el agente nunca lee otro schema.
 * Valida cada respuesta antes de usarla (CLAUDE.md: toda entrada externa).
 */
export function createServicesApi(baseUrl: string, fetchFn: typeof fetch = fetch) {
  const base = baseUrl.replace(/\/$/, "");

  async function call(path: string, init?: RequestInit): Promise<unknown> {
    const response = await fetchFn(`${base}${path}`, {
      ...init,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    const body: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const message = isRecord(body) && isRecord(body.error) ? body.error.message : undefined;
      throw new ServiceApiError(
        `${path} respondió ${response.status}: ${typeof message === "string" ? message : "sin detalle"}`,
      );
    }
    return body;
  }

  return {
    inventory: async () => listOf(await call("/dashboard"), "inventory", isStock),
    ordersSummary: async ({ from, to }: { from?: string; to?: string }) => {
      const query = new URLSearchParams({ ...(from ? { from } : {}), ...(to ? { to } : {}) });
      const body = await call(
        `/dashboard/orders/summary${query.size ? `?${query.toString()}` : ""}`,
      );
      if (!isSummary(body))
        throw new ServiceApiError("Respuesta inesperada del resumen de órdenes");
      return body;
    },
    purchases: async () => listOf(await call("/purchases?limit=100"), "purchases", isPurchase),
    recipes: async () => listOf(await call("/recipes"), "recipes", isRecipe),
    createOrders: async (quantity: number): Promise<CreatedBatch> => {
      const body = await call("/orders", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ quantity }),
      });
      if (!isRecord(body) || typeof body.batchId !== "string") {
        throw new ServiceApiError("Respuesta inesperada de POST /orders");
      }
      return { batchId: body.batchId };
    },
  };
}

export type ServicesApi = ReturnType<typeof createServicesApi>;
