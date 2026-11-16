import { logger } from "@alegra-free-lunch/shared";
import type { LlmClient } from "../../domain/llm";
import { required } from "../runtime";
import { cachedApiKey } from "./api-key";
import { claudeMessages, createClaudeClient } from "./claude";
import { createGeminiClient, createModelPool, DEFAULT_GEMINI_MODELS } from "./gemini";

export type LlmProvider = "gemini" | "claude";

/** Lista separada por comas; vacía o ausente, los modelos por defecto. */
export function parseModels(raw: string | undefined): string[] {
  const models = (raw ?? "")
    .split(",")
    .map((m) => m.trim())
    .filter(Boolean);
  return models.length > 0 ? models : DEFAULT_GEMINI_MODELS;
}

/**
 * Elige el proveedor con LLM_PROVIDER (por defecto Gemini, ADR-16). Cada uno lee su API key de SSM
 * con el nombre del parámetro en su variable de entorno.
 */
export function createLlmClient(env: NodeJS.ProcessEnv = process.env): LlmClient {
  const provider = (env.LLM_PROVIDER?.trim() || "gemini") as LlmProvider;
  switch (provider) {
    case "gemini":
      return createGeminiClient({
        apiKey: cachedApiKey(required(env, "GEMINI_API_KEY_PARAM")),
        pool: createModelPool(parseModels(env.GEMINI_MODELS)),
        onSkip: (model, reason) => logger.warn("gemini model skipped", { model, reason }),
      });
    case "claude":
      return createClaudeClient(
        claudeMessages(cachedApiKey(required(env, "ANTHROPIC_API_KEY_PARAM"))),
      );
    default:
      throw new Error(`LLM_PROVIDER desconocido: ${String(provider)}`);
  }
}
