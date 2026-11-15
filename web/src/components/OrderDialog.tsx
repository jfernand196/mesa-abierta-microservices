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

interface QuantityFieldProps {
  raw: string;
  onChange: (raw: string) => void;
  invalid: boolean;
}

function QuantityField({ raw, onChange, invalid }: QuantityFieldProps) {
  return (
    <div className="grid gap-2">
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
        className="min-h-12 w-full rounded-lg border border-gray-300 px-3 text-lg tabular-nums aria-invalid:border-out-600"
      />
      <p id="quantity-help" className={invalid ? "text-sm text-out-700" : "text-sm text-gray-600"}>
        Un número entero de 1 a {MAX_BATCH_QUANTITY}.
      </p>
    </div>
  );
}

/** La acción principal: una sola pregunta, cuántos platos (POST /orders). */
export function OrderDialog({ open, onOpenChange, onOrdered }: OrderDialogProps) {
  const [raw, setRaw] = useState("10");
  const [sending, setSending] = useState(false);
  const quantity = parseQuantity(raw);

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
          <QuantityField raw={raw} onChange={setRaw} invalid={quantity === null} />
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="ghost">Cancelar</Button>
            </DialogClose>
            <Button type="submit" variant="primary" disabled={quantity === null || sending}>
              {sending ? "Pidiendo…" : "Pedir"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
