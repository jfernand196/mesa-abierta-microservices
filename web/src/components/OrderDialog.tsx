import { MAX_BATCH_QUANTITY } from "@alegra-free-lunch/shared/api";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { api, parseQuantity } from "../lib/api";
import { Button } from "./ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from "./ui/dialog";

interface OrderDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Tras un pedido aceptado: consulta el tablero sin esperar al siguiente ciclo. */
  onOrdered: () => void;
}

/** Cantidades de un clic; más de este número el pedido puede tardar (aviso). */
const QUICK_QUANTITIES = [10, 50, 100, 200];
const SLOW_ABOVE = 100;

interface QuantityFieldProps {
  raw: string;
  onChange: (raw: string) => void;
  quantity: number | null;
  invalid: boolean;
}

function QuantityField({ raw, onChange, quantity, invalid }: QuantityFieldProps) {
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap gap-2" role="group" aria-label="Cantidades rápidas">
        {QUICK_QUANTITIES.map((n) => (
          <Button
            key={n}
            variant="outline"
            aria-pressed={quantity === n}
            className="min-h-9 px-3 aria-pressed:border-brand-700 aria-pressed:bg-brand-50 aria-pressed:text-brand-700"
            onClick={() => onChange(String(n))}
          >
            {n}
          </Button>
        ))}
      </div>
      <input
        id="quantity"
        type="number"
        inputMode="numeric"
        min={1}
        max={MAX_BATCH_QUANTITY}
        step={1}
        autoFocus
        value={raw}
        onChange={(e) => onChange(e.target.value)}
        aria-label="Cantidad de platos"
        aria-invalid={invalid}
        aria-describedby="quantity-help"
        className="min-h-12 w-full [appearance:textfield] rounded-lg border border-gray-300 px-3 text-lg tabular-nums aria-invalid:border-out-600 [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
      />
      <p id="quantity-help" className={invalid ? "text-sm text-out-700" : "text-sm text-gray-600"}>
        {invalid
          ? `Escribe un número entero entre 1 y ${MAX_BATCH_QUANTITY}.`
          : `Un número entero de 1 a ${MAX_BATCH_QUANTITY}.`}
      </p>
      {quantity !== null && quantity > SLOW_ABOVE && (
        <p role="status" className="rounded-lg bg-low-50 px-3 py-2 text-sm text-low-800">
          Con más de {SLOW_ABOVE} platos puede tardar unos 30 segundos: se compra en la plaza lo que
          le falte a la bodega.
        </p>
      )}
    </div>
  );
}

/** Texto del botón: "Pedir 10 platos", o "Pedir platos" mientras la cantidad no es válida. */
export function orderLabel(quantity: number | null): string {
  if (quantity === null) return "Pedir platos";
  return `Pedir ${quantity} ${quantity === 1 ? "plato" : "platos"}`;
}

/** La acción principal: una sola pregunta, cuántos platos (POST /orders). */
export function OrderDialog({ open, onOpenChange, onOrdered }: OrderDialogProps) {
  const [raw, setRaw] = useState("10");
  const [sending, setSending] = useState(false);
  const quantity = parseQuantity(raw);
  const invalid = raw.trim() !== "" && quantity === null;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (quantity === null || sending) return;
    setSending(true);
    try {
      await api.createOrders(quantity);
      toast.success(
        quantity === 1
          ? "Listo: 1 plato va a la cocina."
          : `Listo: ${quantity} platos van a la cocina.`,
      );
      onOpenChange(false);
      onOrdered();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "No se pudo hacer el pedido.");
    } finally {
      setSending(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <form className="grid gap-5" onSubmit={(e) => void submit(e)}>
          <DialogTitle>¿Cuántos platos quieres pedir?</DialogTitle>
          <DialogDescription>La cocina asigna una receta al azar a cada plato.</DialogDescription>
          <QuantityField raw={raw} onChange={setRaw} quantity={quantity} invalid={invalid} />
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="ghost">Cancelar</Button>
            </DialogClose>
            <Button type="submit" variant="primary" disabled={quantity === null || sending}>
              {sending ? "Pidiendo..." : orderLabel(quantity)}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
