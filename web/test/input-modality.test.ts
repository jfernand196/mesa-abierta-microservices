import { describe, expect, it } from "vitest";
import { trackInputModality } from "../src/lib/input-modality";

function fakeDocument() {
  const listeners = new Map<string, () => void>();
  const dataset: Record<string, string | undefined> = {};
  return {
    dataset,
    fire: (type: string) => listeners.get(type)?.(),
    target: {
      addEventListener: (type: "pointerdown" | "keydown", listener: () => void) => {
        listeners.set(type, listener);
      },
      documentElement: { dataset },
    },
  };
}

describe("seguimiento del último input", () => {
  it("marca pointer con el mouse y keyboard con el teclado, y alterna", () => {
    const doc = fakeDocument();
    trackInputModality(doc.target);

    doc.fire("pointerdown");
    expect(doc.dataset.input).toBe("pointer");
    doc.fire("keydown");
    expect(doc.dataset.input).toBe("keyboard");
    doc.fire("pointerdown");
    expect(doc.dataset.input).toBe("pointer");
  });

  it("no marca nada hasta que haya un primer input", () => {
    const doc = fakeDocument();
    trackInputModality(doc.target);
    expect(doc.dataset.input).toBeUndefined();
  });
});
