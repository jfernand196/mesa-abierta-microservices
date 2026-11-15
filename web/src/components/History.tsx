import type { Order, Purchase, Recipe } from "@alegra-free-lunch/shared/api";
import { useState } from "react";
import { useResource, type Resource } from "../hooks";
import { api } from "../lib/api";
import { formatDateTime, INGREDIENT_LABELS, shortId, STATUS_LABELS } from "../labels";
import { DataTable, type TableColumn } from "./DataTable";
import { EmptyState } from "./EmptyState";

const NOTE = "últimos 100";

const purchaseColumns: TableColumn<Purchase>[] = [
  { key: "createdAt", header: "Fecha", value: (p) => formatDateTime(p.createdAt) },
  { key: "ingredient", header: "Ingrediente", value: (p) => INGREDIENT_LABELS[p.ingredient] },
  { key: "requested", header: "Pedido", value: (p) => p.requested },
  { key: "quantitySold", header: "Vendido", value: (p) => p.quantitySold },
  { key: "attempt", header: "Intento", value: (p) => p.attempt },
  {
    key: "result",
    header: "Resultado",
    value: (p) => (p.quantitySold > 0 ? "Exitosa" : "Sin venta"),
    render: (p) =>
      p.quantitySold > 0 ? (
        <span className="badge ok">✓ Exitosa</span>
      ) : (
        <span className="badge out">✕ Sin venta</span>
      ),
  },
  { key: "orderId", header: "Orden", value: (p) => p.orderId, render: (p) => shortId(p.orderId) },
];

function orderColumns(recipeNames: Map<string, string>): TableColumn<Order>[] {
  return [
    { key: "createdAt", header: "Pedido", value: (o) => formatDateTime(o.createdAt) },
    { key: "id", header: "Orden", value: (o) => o.id, render: (o) => shortId(o.id) },
    { key: "status", header: "Estado", value: (o) => STATUS_LABELS[o.status] },
    {
      key: "recipe",
      header: "Receta",
      value: (o) => (o.recipeId ? (recipeNames.get(o.recipeId) ?? o.recipeId) : "—"),
    },
    { key: "deliveredAt", header: "Entregado", value: (o) => formatDateTime(o.deliveredAt) },
  ];
}

const recipeColumns: TableColumn<Recipe>[] = [
  { key: "name", header: "Receta", value: (r) => r.name },
  {
    key: "ingredients",
    header: "Ingredientes",
    value: (r) =>
      r.ingredients.map((i) => `${INGREDIENT_LABELS[i.ingredient]} × ${i.quantity}`).join(", "),
  },
];

function PurchasesTab({ onStart }: { onStart: () => void }) {
  return (
    <DataTable
      resource={useResource(api.purchases)}
      columns={purchaseColumns}
      rowKey={(p) => p.id}
      filename="compras.csv"
      note={NOTE}
      empty={
        <EmptyState
          message="Aún no hay compras: la plaza compra cuando a la bodega le falta un ingrediente."
          actionLabel="Pedir platos"
          onAction={onStart}
        />
      }
    />
  );
}

function OrdersTab({
  recipeNames,
  onStart,
}: {
  recipeNames: Map<string, string>;
  onStart: () => void;
}) {
  return (
    <DataTable
      resource={useResource(api.orders)}
      columns={orderColumns(recipeNames)}
      rowKey={(o) => o.id}
      filename="pedidos.csv"
      note={NOTE}
      empty={
        <EmptyState
          message="Aún no hay pedidos. Pide tu primer lote."
          actionLabel="Pedir platos"
          onAction={onStart}
        />
      }
    />
  );
}

const TABS = [
  { id: "purchases", label: "Compras" },
  { id: "orders", label: "Pedidos" },
  { id: "recipes", label: "Recetas" },
] as const;
type TabId = (typeof TABS)[number]["id"];

interface HistoryProps {
  recipes: Resource<Recipe[]>;
  recipeNames: Map<string, string>;
  onStart: () => void;
}

/** Historiales por pestaña; cada uno consulta su servicio solo al abrirse (ADR-10). */
export function History({ recipes, recipeNames, onStart }: HistoryProps) {
  const [tab, setTab] = useState<TabId>("purchases");
  return (
    <section className="card history">
      <div className="tabs" role="tablist" aria-label="Historiales">
        {TABS.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            className={tab === id ? "tab active" : "tab"}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </div>
      <div role="tabpanel">
        {tab === "purchases" && <PurchasesTab onStart={onStart} />}
        {tab === "orders" && <OrdersTab recipeNames={recipeNames} onStart={onStart} />}
        {tab === "recipes" && (
          <DataTable
            resource={recipes}
            columns={recipeColumns}
            rowKey={(r) => r.id}
            filename="recetas.csv"
            empty={<EmptyState message="El catálogo de recetas está vacío." />}
          />
        )}
      </div>
    </section>
  );
}
