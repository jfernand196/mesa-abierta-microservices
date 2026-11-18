import { WifiOff } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { AppHeader } from "./components/AppHeader";
import { AssistantPanel } from "./components/AssistantPanel";
import { Card } from "./components/Card";
import { History } from "./components/History";
import { Inventory } from "./components/Inventory";
import { Kanban } from "./components/Kanban";
import { Kpis } from "./components/Kpis";
import { OrderDialog } from "./components/OrderDialog";
import { Toaster } from "./components/ui/sonner";
import { useDashboard, useHistoryNavigation, useResource } from "./hooks";
import { api } from "./lib/api";
import { totalOrders } from "./lib/summary";

const Loading = () => <p className="py-10 text-center text-sm text-gray-500">Cargando…</p>;

/** Un aviso por caída de conexión, no uno cada 2 s: sonner reemplaza el toast con el mismo id. */
function useConnectionToast(error: string | undefined) {
  useEffect(() => {
    if (error) toast.error(error, { id: "dashboard", icon: <WifiOff className="size-4" /> });
    else toast.dismiss("dashboard");
  }, [error]);
}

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
  const [historySection, historyTitle, history] = useHistoryNavigation();

  useConnectionToast(error);

  return (
    <>
      <AppHeader
        updatedAt={updatedAt}
        error={error}
        onAssist={() => setAssisting(true)}
        onStart={startOrder}
      />

      <main className="mx-auto grid max-w-7xl gap-4 px-4 py-6 sm:gap-6 sm:px-6">
        <Kpis {...(data ? { kpis: data.kpis } : {})} />
        {/* Kanban a todo el ancho: 5 columnas necesitan espacio para leer el nombre de la receta. */}
        <Card title="Órdenes en vivo">
          {data ? (
            <Kanban
              data={data}
              recipeNames={recipeNames}
              onStart={startOrder}
              onShowDelivered={history.showDelivered}
            />
          ) : (
            <Loading />
          )}
        </Card>
        <Card title="Inventario">
          {data ? <Inventory inventory={data.inventory} /> : <Loading />}
        </Card>
        <History
          recipes={recipes}
          recipeNames={recipeNames}
          onStart={startOrder}
          tab={history.tab}
          onTabChange={history.setTab}
          ordersFilter={history.ordersFilter}
          ordersTotal={data ? totalOrders(data.ordersByStatus) : undefined}
          sectionRef={historySection}
          titleRef={historyTitle}
        />
      </main>

      <OrderDialog open={ordering} onOpenChange={setOrdering} onOrdered={refresh} />
      <AssistantPanel open={assisting} onOpenChange={setAssisting} onOrdered={refresh} />
      <Toaster />
    </>
  );
}
