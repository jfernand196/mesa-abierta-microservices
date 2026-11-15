import {
  createEvent,
  logger,
  type DomainEvent,
  type EventContext,
  type Ingredient,
  type IngredientQuantity,
} from "@alegra-free-lunch/shared";

/** Intentos rápidos por ingrediente en cada invocación (ADR-11, "Compras en la plaza"). */
export const MAX_ATTEMPTS = 3;

/** Error de la plaza. `retryable: false` para un 4xx que no es 429: repetirlo no sirve (§5.1). */
export class PlazaError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
  ) {
    super(message);
    this.name = "PlazaError";
  }
}

/** Una llamada a la plaza, tal como se registra en `market.purchases`. */
export interface PurchaseAttempt {
  ingredient: Ingredient;
  /** Lo que faltaba al hacer esta llamada. */
  requested: number;
  quantitySold: number;
  /** 1 a `MAX_ATTEMPTS`, dentro de la invocación. */
  attempt: number;
}

export interface PurchasePorts {
  /** Una compra en la plaza: devuelve `quantitySold` o lanza `PlazaError`. */
  buy: (ingredient: Ingredient) => Promise<number>;
  /** Registra el intento en su propia transacción corta, justo después de la llamada. */
  record: (attempt: PurchaseAttempt) => Promise<void>;
  sleep: (ms: number) => Promise<void>;
  /** [0, 1), para el jitter. */
  random: () => number;
}

/** Backoff corto entre intentos: 200 ms, 400 ms… más hasta 100 ms de jitter. */
export function retryDelayMs(attempt: number, random: () => number): number {
  return 200 * 2 ** (attempt - 1) + Math.floor(random() * 100);
}

/**
 * Espera antes de volver a recibir un mensaje sin compras, según su recepción _n_:
 * `min(5 × 2^(n−1), 60)` s → 5, 10, 20, 40, 60, 60… (ADR-11).
 */
export function visibilityBackoffSeconds(receiveCount: number): number {
  const n = Math.max(1, Math.floor(receiveCount));
  return Math.min(5 * 2 ** (n - 1), 60);
}

async function attemptOnce(ingredient: Ingredient, ports: PurchasePorts) {
  try {
    return { sold: await ports.buy(ingredient), stop: false };
  } catch (error) {
    const retryable = !(error instanceof PlazaError) || error.retryable;
    logger.warn("plaza call failed", { ingredient, retryable, error });
    // Un intento fallido también se registra: vendió 0.
    return { sold: 0, stop: !retryable };
  }
}

/**
 * Compra un ingrediente con hasta `MAX_ATTEMPTS` llamadas, hasta conseguir lo que falta. La
 * plaza vende lo que tenga (0 a n) sin importar lo pedido: el excedente queda en bodega.
 */
export async function buyWithRetries(
  { ingredient, quantity }: IngredientQuantity,
  ports: PurchasePorts,
): Promise<number> {
  let bought = 0;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS && bought < quantity; attempt++) {
    if (attempt > 1) await ports.sleep(retryDelayMs(attempt - 1, ports.random));
    const { sold, stop } = await attemptOnce(ingredient, ports);
    await ports.record({ ingredient, requested: quantity - bought, quantitySold: sold, attempt });
    bought += sold;
    if (stop) break;
  }
  return bought;
}

/**
 * Compra todos los faltantes **en paralelo** (en secuencia no caben en el timeout de la
 * Lambda, ADR-11). Devuelve solo lo que se consiguió.
 */
export async function buyAll(
  missing: readonly IngredientQuantity[],
  ports: PurchasePorts,
): Promise<IngredientQuantity[]> {
  const bought = await Promise.all(
    missing.map(async (item) => ({
      ingredient: item.ingredient,
      quantity: await buyWithRetries(item, ports),
    })),
  );
  return bought.filter((item) => item.quantity > 0);
}

/** Sin stock (§4.4): la plaza no es dueña del inventario. */
export function purchasedEvent(
  orderId: string,
  purchased: IngredientQuantity[],
  context: EventContext,
): DomainEvent {
  return createEvent("ingredients.purchased", { orderId, purchased }, context);
}
