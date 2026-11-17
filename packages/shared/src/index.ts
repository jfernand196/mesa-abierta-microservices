// Entrada pura: sin pg, AWS ni efectos al importarla, para que `src/domain` la pueda usar.
// El cliente de base de datos vive en `@alegra-free-lunch/shared/db`.
export { isRecord, isUuid } from "./guards";
export { errorResponse, jsonResponse, type ApiError, type ErrorCode } from "./http";
export { INGREDIENTS, isIngredient, type Ingredient, type IngredientQuantity } from "./ingredients";
export {
  EVENT_TYPES,
  type DomainEvent,
  type EventEnvelope,
  type EventPayloads,
  type EventType,
  type StockLevel,
} from "./events";
export { InvalidEventError, parseEvent } from "./event-validation";
export { createEvent, type EventContext } from "./event-factory";
export { createLogger, logger, type LogFields, type Logger, type LogLevel } from "./logger";
export type { ServiceName } from "./services";
export {
  AI_LIMITS,
  isBatchQuantity,
  MAX_BATCH_QUANTITY,
  ORDER_STATUSES,
  type AiTurn,
  type AnswerTable,
  type AskRequest,
  type AskResponse,
  type ConfirmDraftResponse,
  type CreateOrdersResponse,
  type DashboardKpis,
  type DashboardOrder,
  type DashboardPurchase,
  type DashboardStock,
  type DashboardView,
  type Order,
  type OrderDraft,
  type OrderStatus,
  type OrdersSummary,
  type Purchase,
  type Recipe,
} from "./api";
