import {
  INGREDIENTS,
  isBatchQuantity,
  isIngredient,
  type DashboardStock,
  type OrderDraft,
  type OrdersSummary,
  type Purchase,
  type Recipe,
} from "@alegra-free-lunch/shared";

/**
 * Lo que las tools pueden consultar o crear. Las lecturas van por las APIs HTTP de los servicios,
 * nunca por otro schema (ADR-14); `createDraft` solo guarda un borrador (ADR-07, ADR-15).
 */
export interface ToolPorts {
  inventory: () => Promise<DashboardStock[]>;
  ordersSummary: (range: { from?: string; to?: string }) => Promise<OrdersSummary>;
  purchases: () => Promise<Purchase[]>;
  recipes: () => Promise<Recipe[]>;
  createDraft: (dishes: number) => Promise<OrderDraft>;
}

/** Definición de una tool en el formato de la API de Claude (sin depender del SDK). */
export interface ToolSpec {
  name: string;
  description: string;
  input_schema: { type: "object"; properties: Record<string, unknown>; required?: string[] };
}

export const TOOL_SPECS: ToolSpec[] = [
  {
    name: "get_inventory",
    description:
      "Stock actual de los 10 ingredientes de la bodega. Trae ya calculadas las listas outOfStock (stock 0) y lowStock (stock 1 o 2): úsalas tal cual.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "get_orders_summary",
    description:
      "Resumen de las órdenes (platos) creadas en un rango: total, cuántas hay en cada estado, platos por receta y tiempo promedio de entrega en segundos. Sin from ni to, resume hoy (Bogotá) hasta ahora. Rango máximo de 31 días.",
    input_schema: {
      type: "object",
      properties: {
        from: { type: "string", description: "Inicio del rango, ISO 8601 con zona (inclusive)." },
        to: { type: "string", description: "Fin del rango, ISO 8601 con zona (exclusivo)." },
      },
    },
  },
  {
    name: "get_purchase_history",
    description:
      "Intentos de compra en la plaza de mercado, los más recientes primero (últimos 100). Cada intento tiene lo pedido y lo vendido; quantitySold 0 es una compra fallida.",
    input_schema: {
      type: "object",
      properties: {
        ingredient: {
          type: "string",
          enum: [...INGREDIENTS],
          description: "Solo este ingrediente.",
        },
        onlyFailed: {
          type: "boolean",
          description: "Solo los intentos en los que no se vendió nada.",
        },
        todayOnly: { type: "boolean", description: "Solo los de hoy (Bogotá)." },
      },
    },
  },
  {
    name: "get_recipes",
    description: "Las recetas del menú con sus ingredientes y cantidades.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "propose_order",
    description:
      "Propone pedir platos. NO crea el pedido: crea un borrador que el gerente debe confirmar con un clic en la pantalla, y vence a los 15 minutos. Úsala solo cuando el gerente pida platos explícitamente.",
    input_schema: {
      type: "object",
      properties: {
        dishes: { type: "integer", description: "Cantidad de platos, de 1 a 500." },
      },
      required: ["dishes"],
    },
  },
];

/** Error de entrada de una tool: vuelve al modelo como `is_error` para que corrija. */
export class ToolInputError extends Error {}

/** Hasta este stock un ingrediente es "poco stock" (una receta suele pedir 1 o 2). */
export const LOW_STOCK_MAX = 2;

/** Colombia no tiene horario de verano: la medianoche del gerente es siempre UTC−5. */
const BOGOTA_OFFSET_MS = 5 * 3_600_000;
const DAY_MS = 86_400_000;

/**
 * Fecha y hora en Bogotá, lista para mostrar. Las tools entregan las horas ya convertidas: el
 * modelo no hace cálculos de fechas (Flash-Lite mostraba la hora UTC como si fuera de Bogotá).
 */
export const bogotaTime = (iso: string) =>
  new Date(iso).toLocaleString("es-CO", {
    timeZone: "America/Bogota",
    dateStyle: "short",
    timeStyle: "medium",
  });

export function startOfBogotaDay(now: Date): Date {
  const local = now.getTime() - BOGOTA_OFFSET_MS;
  return new Date(local - (local % DAY_MS) + BOGOTA_OFFSET_MS);
}

const optionalString = (input: Record<string, unknown>, key: string) => {
  const value = input[key];
  if (value === undefined) return undefined;
  if (typeof value !== "string") throw new ToolInputError(`${key} debe ser texto`);
  return value;
};

const optionalBoolean = (input: Record<string, unknown>, key: string) => {
  const value = input[key];
  if (value !== undefined && typeof value !== "boolean") {
    throw new ToolInputError(`${key} debe ser true o false`);
  }
  return value === true;
};

function filterPurchases(purchases: Purchase[], input: Record<string, unknown>, now: Date) {
  const ingredient = optionalString(input, "ingredient");
  if (ingredient !== undefined && !isIngredient(ingredient)) {
    throw new ToolInputError(`ingredient debe ser uno de: ${INGREDIENTS.join(", ")}`);
  }
  const onlyFailed = optionalBoolean(input, "onlyFailed");
  const since = optionalBoolean(input, "todayOnly") ? startOfBogotaDay(now).getTime() : 0;
  return purchases.filter(
    (p) =>
      (ingredient === undefined || p.ingredient === ingredient) &&
      (!onlyFailed || p.quantitySold === 0) &&
      Date.parse(p.createdAt) >= since,
  );
}

/** Ejecuta una tool ya validada. El resultado vuelve al modelo como JSON. */
export async function runTool(
  name: string,
  input: Record<string, unknown>,
  ports: ToolPorts,
  now: Date,
): Promise<unknown> {
  switch (name) {
    case "get_inventory": {
      const inventory = (await ports.inventory()).map(({ ingredient, quantity }) => ({
        ingredient,
        quantity,
      }));
      // Las listas las calcula el código, no el modelo: un modelo pequeño omitía ingredientes.
      return {
        inventory,
        outOfStock: inventory.filter((i) => i.quantity === 0),
        lowStock: inventory.filter((i) => i.quantity >= 1 && i.quantity <= LOW_STOCK_MAX),
      };
    }
    case "get_orders_summary": {
      const from = optionalString(input, "from");
      const to = optionalString(input, "to");
      const summary = await ports.ordersSummary({
        ...(from ? { from } : {}),
        ...(to ? { to } : {}),
      });
      return { ...summary, from: bogotaTime(summary.from), to: bogotaTime(summary.to) };
    }
    case "get_purchase_history": {
      const purchases = filterPurchases(await ports.purchases(), input, now);
      return {
        count: purchases.length,
        purchases: purchases.map(({ createdAt, ...rest }) => ({
          ...rest,
          createdAtBogota: bogotaTime(createdAt),
        })),
      };
    }
    case "get_recipes":
      return { recipes: await ports.recipes() };
    case "propose_order": {
      if (!isBatchQuantity(input.dishes))
        throw new ToolInputError("dishes debe ser un entero de 1 a 500");
      const draft = await ports.createDraft(input.dishes);
      return {
        draft: { ...draft, expiresAt: bogotaTime(draft.expiresAt) },
        requiresConfirmation: true,
      };
    }
    default:
      throw new ToolInputError(`La tool ${name} no existe`);
  }
}
