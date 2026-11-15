import type { APIGatewayProxyStructuredResultV2 } from "aws-lambda";

/** Códigos de error de la API (PLANNING §3.2, "Formato de error de la API"). */
export type ErrorCode =
  | "VALIDATION_ERROR"
  | "NOT_FOUND"
  | "CONFLICT"
  | "RATE_LIMITED"
  | "INTERNAL_ERROR";

const STATUS: Record<ErrorCode, number> = {
  VALIDATION_ERROR: 400,
  NOT_FOUND: 404,
  CONFLICT: 409,
  RATE_LIMITED: 429,
  INTERNAL_ERROR: 500,
};

export interface ApiError {
  error: { code: ErrorCode; message: string; details?: Record<string, unknown> };
}

export function jsonResponse(statusCode: number, body: unknown): APIGatewayProxyStructuredResultV2 {
  return {
    statusCode,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  };
}

export function errorResponse(
  code: ErrorCode,
  message: string,
  details?: Record<string, unknown>,
): APIGatewayProxyStructuredResultV2 {
  const body: ApiError = { error: details ? { code, message, details } : { code, message } };
  return jsonResponse(STATUS[code], body);
}
