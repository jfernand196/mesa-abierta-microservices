import { logger } from "@alegra-free-lunch/shared";
import type { LlmClient } from "../../domain/llm";
import { required } from "../runtime";
import { cachedApiKey } from "./api-key";
import { claudeMessages, createClaudeClient } from "./claude";
import {
  createGeminiClient,
  createModelPool,
  DEFAULT_GEMINI_MODELS,
  type ThinkingLevel,
} from "./gemini";

export type LlmProvider = "gemini" | "claude";

/** Lista separada por comas; vacía o ausente, los modelos por defecto. */
export function parseModels(raw: string | undefined): string[] {
  const models = (raw ?? "")
    .split(",")
    .map((m) => m.trim())
    .filter(Boolean);
  return models.length > 0 ? models : DEFAULT_GEMINI_MODELS;
}

const THINKING_LEVELS: readonly string[] = ["minimal", "low", "medium", "high"];

/** `GEMINI_THINKING_LEVEL`; ausente, el modelo usa su razonamiento por defecto. Un valor raro falla al arrancar. */
export function parseThinkingLevel(raw: string | undefined): ThinkingLevel | undefined {
  const level = raw?.trim().toLowerCase();
  if (!level) return undefined;
  if (!THINKING_LEVELS.includes(level)) throw new Error(`GEMINI_THINKING_LEVEL inválido: ${level}`);
  return level as ThinkingLevel;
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
        thinkingLevel: parseThinkingLevel(env.GEMINI_THINKING_LEVEL),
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
