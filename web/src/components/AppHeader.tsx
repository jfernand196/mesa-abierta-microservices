import { Sparkles, UtensilsCrossed } from "lucide-react";
import { LiveIndicator } from "./LiveIndicator";
import { Button } from "./ui/button";

interface AppHeaderProps {
  updatedAt?: number | undefined;
  error?: string | undefined;
  onAssist: () => void;
  onStart: () => void;
}

/** Título con el indicador en vivo y las dos acciones: el asistente y pedir platos. */
export function AppHeader({ updatedAt, error, onAssist, onStart }: AppHeaderProps) {
  return (
    <header className="border-b border-gray-200 bg-white">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-3 px-4 py-4 sm:px-6">
        <UtensilsCrossed className="size-6 text-brand-700" aria-hidden="true" />
        <div className="mr-auto">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <h1 className="text-lg font-semibold">Mesa Abierta</h1>
            <LiveIndicator updatedAt={updatedAt} error={error} />
          </div>
          <p className="text-sm text-gray-600">Jornada de almuerzo gratis, en vivo</p>
        </div>
        {/* Abre el panel lateral del asistente (PLANNING §7). En celular, solo ícono. */}
        <Button variant="outline" onClick={onAssist} aria-label="Asistente">
          <Sparkles className="text-brand-700" aria-hidden="true" />{" "}
          <span className="hidden sm:inline">Asistente</span>
        </Button>
        <Button variant="primary" onClick={onStart} className="w-full sm:w-auto">
          <UtensilsCrossed aria-hidden="true" /> Pedir platos
        </Button>
      </div>
    </header>
  );
}
