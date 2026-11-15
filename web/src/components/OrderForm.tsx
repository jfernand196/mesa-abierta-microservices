import { MAX_BATCH_QUANTITY } from "@alegra-free-lunch/shared/api";
import { useState, type FormEvent, type RefObject } from "react";
import { api, parseQuantity } from "../lib/api";

interface OrderFormProps {
  inputRef: RefObject<HTMLInputElement | null>;
  /** Tras un pedido aceptado: consulta el tablero sin esperar al siguiente ciclo. */
  onOrdered: () => void;
}

type Feedback = { kind: "ok" | "error"; text: string } | null;

/** La acción principal de la pantalla: pedir un lote de platos (POST /orders). */
export function OrderForm({ inputRef, onOrdered }: OrderFormProps) {
  const [raw, setRaw] = useState("10");
  const [sending, setSending] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const quantity = parseQuantity(raw);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (quantity === null || sending) return;
    setSending(true);
    setFeedback(null);
    try {
      await api.createOrders(quantity);
      const platos = quantity === 1 ? "1 plato va" : `${quantity} platos van`;
      setFeedback({ kind: "ok", text: `Listo: ${platos} a la cocina.` });
      onOrdered();
    } catch (error) {
      setFeedback({ kind: "error", text: error instanceof Error ? error.message : String(error) });
    } finally {
      setSending(false);
    }
  }

  return (
    <form className="card order-form" onSubmit={(e) => void submit(e)}>
      <label htmlFor="quantity">¿Cuántos platos?</label>
      <div className="order-row">
        <input
          id="quantity"
          ref={inputRef}
          type="number"
          inputMode="numeric"
          min={1}
          max={MAX_BATCH_QUANTITY}
          step={1}
          value={raw}
          onChange={(e) => setRaw(e.target.value)}
          aria-invalid={quantity === null}
          aria-describedby="quantity-help"
        />
        <button type="submit" className="button primary" disabled={quantity === null || sending}>
          {sending ? "Pidiendo…" : "Pedir platos"}
        </button>
      </div>
      <p id="quantity-help" className={`help ${feedback?.kind ?? ""}`} role="status">
        {quantity === null
          ? `Escribe un número entero de 1 a ${MAX_BATCH_QUANTITY}.`
          : (feedback?.text ?? "La cocina asigna una receta al azar a cada plato.")}
      </p>
    </form>
  );
}
