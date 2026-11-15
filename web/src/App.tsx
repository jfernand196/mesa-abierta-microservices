import { useMemo, useRef } from "react";
import { History } from "./components/History";
import { Inventory } from "./components/Inventory";
import { Kanban } from "./components/Kanban";
import { Kpis } from "./components/Kpis";
import { OrderForm } from "./components/OrderForm";
import { useDashboard, useResource } from "./hooks";
import { api } from "./lib/api";

export function App() {
  const { data, error, refresh } = useDashboard();
  const recipes = useResource(api.recipes);
  const recipeNames = useMemo(
    () => new Map((recipes.data ?? []).map((r) => [r.id, r.name])),
    [recipes.data],
  );
  const quantityRef = useRef<HTMLInputElement>(null);
  const startOrder = () => {
    quantityRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    quantityRef.current?.focus();
  };

  return (
    <main className="layout">
      <header className="top">
        <h1>Almuerzo gratis</h1>
        <p>Pedidos, cocina, bodega y compras en vivo.</p>
      </header>

      {error && (
        <p className="banner" role="alert">
          {error}
        </p>
      )}

      <Kpis kpis={data?.kpis} />
      <OrderForm inputRef={quantityRef} onOrdered={refresh} />

      <div className="split">
        <section className="card">
          <h2>Inventario</h2>
          {data ? <Inventory inventory={data.inventory} /> : <p className="muted">Cargando…</p>}
        </section>
        <section className="card">
          <h2>Órdenes en vivo</h2>
          {data ? (
            <Kanban data={data} recipeNames={recipeNames} onStart={startOrder} />
          ) : (
            <p className="muted">Cargando…</p>
          )}
        </section>
      </div>

      <History recipes={recipes} recipeNames={recipeNames} onStart={startOrder} />
    </main>
  );
}
