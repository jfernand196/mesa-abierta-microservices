/** Lo mínimo del documento que necesita el seguimiento: eventos y el `<html>`. */
interface ModalityTarget {
  addEventListener: (type: "pointerdown" | "keydown", listener: () => void, capture: true) => void;
  documentElement: { dataset: Record<string, string | undefined> };
}

/**
 * Anota en `<html data-input>` si lo último que usó la persona fue el mouse/dedo ("pointer") o el
 * teclado ("keyboard"). El CSS oculta el anillo de foco solo en "pointer" (`focus-ring`).
 */
export function trackInputModality(target: ModalityTarget = document): void {
  const set = (value: "pointer" | "keyboard") => () => {
    target.documentElement.dataset.input = value;
  };
  target.addEventListener("pointerdown", set("pointer"), true);
  target.addEventListener("keydown", set("keyboard"), true);
}
