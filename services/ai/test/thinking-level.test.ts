import { describe, expect, it, vi } from "vitest";

vi.mock("../src/infra/runtime", () => ({ required: vi.fn() }));
vi.mock("../src/infra/llm/api-key", () => ({ cachedApiKey: vi.fn() }));
vi.mock("../src/infra/llm/claude", () => ({
  claudeMessages: vi.fn(),
  createClaudeClient: vi.fn(),
}));

import { parseThinkingLevel } from "../src/infra/llm";

describe("GEMINI_THINKING_LEVEL", () => {
  it("acepta un nivel válido sin importar mayúsculas ni espacios", () => {
    expect(parseThinkingLevel(" Minimal ")).toBe("minimal");
  });

  it("ausente o vacío deja el razonamiento por defecto; uno raro falla al arrancar", () => {
    expect(parseThinkingLevel(undefined)).toBeUndefined();
    expect(parseThinkingLevel("  ")).toBeUndefined();
    expect(() => parseThinkingLevel("maximo")).toThrow("GEMINI_THINKING_LEVEL inválido");
  });
});
