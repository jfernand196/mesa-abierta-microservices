import { MAX_BATCH_QUANTITY, type OrderDraft } from "@alegra-free-lunch/shared";

/** Los borradores vencen a los 15 minutos (ADR-15). */
export const DRAFT_TTL_SECONDS = 15 * 60;

export type DraftStatus = "PENDING" | "CONFIRMED";

/** Un borrador guardado: `expiresAt` en segundos epoch, el formato del TTL de DynamoDB. */
export interface StoredDraft {
  id: string;
  dishes: number;
  status: DraftStatus;
  conversationId: string;
  createdAt: string;
  expiresAt: number;
  batchId?: string;
}

/** Resultado de intentar confirmar un borrador con la escritura condicional. */
export type ConfirmOutcome =
  | { kind: "confirmed"; draft: StoredDraft }
  | { kind: "not_found" }
  | { kind: "expired" }
  | { kind: "already_confirmed" };

export const isValidDishes = (value: unknown): value is number =>
  Number.isInteger(value) && (value as number) >= 1 && (value as number) <= MAX_BATCH_QUANTITY;

export function newDraft(
  dishes: number,
  { id, conversationId, now }: { id: string; conversationId: string; now: Date },
): StoredDraft {
  return {
    id,
    dishes,
    status: "PENDING",
    conversationId,
    createdAt: now.toISOString(),
    expiresAt: Math.floor(now.getTime() / 1000) + DRAFT_TTL_SECONDS,
  };
}

export const toOrderDraft = ({ id, dishes, expiresAt }: StoredDraft): OrderDraft => ({
  id,
  dishes,
  expiresAt: new Date(expiresAt * 1000).toISOString(),
});

/**
 * Por qué falló la escritura condicional, a partir del ítem que había. El TTL de DynamoDB borra
 * con atraso, así que un borrador vencido puede seguir ahí: se mira `expiresAt`.
 */
export function confirmFailure(item: StoredDraft | undefined, nowSeconds: number): ConfirmOutcome {
  if (!item) return { kind: "not_found" };
  if (item.status === "CONFIRMED") return { kind: "already_confirmed" };
  return item.expiresAt <= nowSeconds ? { kind: "expired" } : { kind: "not_found" };
}
