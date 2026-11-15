import type { Ingredient } from "@alegra-free-lunch/shared";
import { PlazaError } from "../domain/purchase";

/** API pública de la plaza del reto (PLANNING §5.1); no es un secreto. */
export const PLAZA_URL = "https://recruitment.alegra.com/api/farmers-market/buy";

/** Timeout HTTP por llamada (§5.1): 3 intentos más los backoffs caben de sobra en 30 s. */
export const PLAZA_TIMEOUT_MS = 3_000;

async function readQuantitySold(res: Response): Promise<number> {
  const body: unknown = await res.json().catch(() => null);
  const sold = (body as { quantitySold?: unknown } | null)?.quantitySold;
  if (!Number.isInteger(sold) || (sold as number) < 0) {
    // Respuesta inesperada de un tercero: se trata como falla transitoria.
    throw new PlazaError("Respuesta inválida de la plaza", true);
  }
  return sold as number;
}

/**
 * Cliente de la plaza: `GET ?ingredient=` → `{ quantitySold }`. 429, 5xx, timeout, red y
 * respuesta inválida son reintentables; cualquier otro 4xx no (§5.1).
 */
export function createPlazaClient(fetchFn: typeof fetch = fetch, url = PLAZA_URL) {
  return async (ingredient: Ingredient): Promise<number> => {
    let res: Response;
    try {
      res = await fetchFn(`${url}?ingredient=${encodeURIComponent(ingredient)}`, {
        signal: AbortSignal.timeout(PLAZA_TIMEOUT_MS),
      });
    } catch (error) {
      throw new PlazaError(`La plaza no respondió: ${String(error)}`, true);
    }
    if (res.ok) return readQuantitySold(res);
    const retryable = res.status === 429 || res.status >= 500;
    throw new PlazaError(`La plaza respondió ${res.status}`, retryable);
  };
}
