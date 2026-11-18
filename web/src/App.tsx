import { Sparkles, UtensilsCrossed, WifiOff } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { AssistantPanel } from "./components/AssistantPanel";
import { Card } from "./components/Card";
import { History } from "./components/History";
import { Inventory } from "./components/Inventory";
import { Kanban } from "./components/Kanban";
import { Kpis } from "./components/Kpis";
import { LiveIndicator } from "./components/LiveIndicator";
import { OrderDialog } from "./components/OrderDialog";
import { Button } from "./components/ui/button";
import { Toaster } from "./components/ui/sonner";
import { useDashboard, useResource } from "./hooks";
import { api } from "./lib/api";

const Loading = () => <p className="py-10 text-center text-sm text-gray-500">Cargando…</p>;

export function App() {
  const { data, error, updatedAt, refresh } = useDashboard();
  const recipes = useResource(api.recipes);
  const recipeNames = useMemo(
    () => new Map((recipes.data ?? []).map((r) => [r.id, r.name])),
    [recipes.data],
  );
  const [ordering, setOrdering] = useState(false);
  const startOrder = () => setOrdering(true);
  const [assisting, setAssisting] = useState(false);

  // Un aviso por caída de conexión, no uno cada 2 s: sonner reemplaza el toast con el mismo id.
  useEffect(() => {
    if (error) toast.error(error, { id: "dashboard", icon: <WifiOff className="size-4" /> });
    else toast.dismiss("dashboard");
  }, [error]);

  return (
    <>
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
          <Button variant="outline" onClick={() => setAssisting(true)} aria-label="Asistente">
            <Sparkles className="text-brand-700" aria-hidden="true" />{" "}
            <span className="hidden sm:inline">Asistente</span>
          </Button>
          <Button variant="primary" onClick={startOrder} className="w-full sm:w-auto">
            <UtensilsCrossed aria-hidden="true" /> Pedir platos
          </Button>
        </div>
      </header>

      <main className="mx-auto grid max-w-7xl gap-4 px-4 py-6 sm:gap-6 sm:px-6">
        <Kpis {...(data ? { kpis: data.kpis } : {})} />
        {/* Kanban a todo el ancho: 5 columnas necesitan espacio para leer el nombre de la receta. */}
        <Card title="Órdenes en vivo">
          {data ? (
            <Kanban data={data} recipeNames={recipeNames} onStart={startOrder} />
          ) : (
            <Loading />
          )}
        </Card>
        <Card title="Inventario">
          {data ? <Inventory inventory={data.inventory} /> : <Loading />}
        </Card>
        <History recipes={recipes} recipeNames={recipeNames} onStart={startOrder} />
      </main>

      <OrderDialog open={ordering} onOpenChange={setOrdering} onOrdered={refresh} />
      <AssistantPanel open={assisting} onOpenChange={setAssisting} onOrdered={refresh} />
      <Toaster />
    </>
  );
}
