import type { Order, Purchase, Recipe } from "@alegra-free-lunch/shared/api";
import { useResource, type HistoryTab, type OrdersFilter, type Resource } from "../hooks";
import { api } from "../lib/api";
import { formatDateTime, formatWhen, INGREDIENT_LABELS, shortId, STATUS_LABELS } from "../labels";
import { ordersSummary, purchasesSummary, deliveryMs } from "../lib/summary";
import { formatDuration } from "../lib/time";
import { DataTable, type TableColumn } from "./DataTable";
import { EmptyState } from "./EmptyState";
import { StatusBadge } from "./StatusBadge";
import { Card } from "./Card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./ui/tabs";

const NOTE = "últimos 100";

const purchaseColumns: TableColumn<Purchase>[] = [
  {
    key: "createdAt",
    header: "Fecha",
    // El CSV y el filtro usan la fecha completa; la pantalla, la hora si es de hoy.
    value: (p) => formatDateTime(p.createdAt),
    render: (p) => formatWhen(p.createdAt),
  },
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
        <StatusBadge level="ok">Exitosa</StatusBadge>
      ) : (
        <StatusBadge level="out">Sin venta</StatusBadge>
      ),
  },
  { key: "orderId", header: "Orden", value: (p) => p.orderId, render: (p) => shortId(p.orderId) },
];

function orderColumns(recipeNames: Map<string, string>): TableColumn<Order>[] {
  return [
    {
      key: "createdAt",
      header: "Pedido el",
      value: (o) => formatDateTime(o.createdAt),
      render: (o) => formatWhen(o.createdAt),
    },
    { key: "id", header: "N.º", value: (o) => o.id, render: (o) => shortId(o.id) },
    { key: "status", header: "Estado", value: (o) => STATUS_LABELS[o.status] },
    {
      key: "recipe",
      header: "Receta",
      value: (o) => (o.recipeId ? (recipeNames.get(o.recipeId) ?? o.recipeId) : "—"),
    },
    {
      key: "time",
      header: "Tiempo",
      value: (o) => {
        const ms = deliveryMs(o);
        return ms === null ? "—" : formatDuration(ms);
      },
    },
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

function PurchasesTab() {
  return (
    <DataTable
      resource={useResource(api.purchases)}
      columns={purchaseColumns}
      rowKey={(p) => p.id}
      filename="compras.csv"
      note={NOTE}
      summary={purchasesSummary}
      empty={
        <EmptyState message="Aún no hay compras. La plaza de mercado compra cuando a la bodega le falta un ingrediente." />
      }
    />
  );
}

function OrdersTab({
  recipeNames,
  onStart,
  initialQuery,
}: {
  recipeNames: Map<string, string>;
  onStart: () => void;
  initialQuery?: string;
}) {
  return (
    <DataTable
      resource={useResource(api.orders)}
      columns={orderColumns(recipeNames)}
      rowKey={(o) => o.id}
      filename="pedidos.csv"
      note={NOTE}
      summary={ordersSummary}
      {...(initialQuery ? { initialQuery } : {})}
      empty={
        <EmptyState
          message="Aún no hay pedidos. ¡Pide tu primer lote!"
          actionLabel="Pedir platos"
          onAction={onStart}
        />
      }
    />
  );
}

interface HistoryProps {
  recipes: Resource<Recipe[]>;
  recipeNames: Map<string, string>;
  onStart: () => void;
  tab: HistoryTab;
  onTabChange: (tab: HistoryTab) => void;
  ordersFilter?: OrdersFilter | undefined;
}

/**
 * Historiales en pestañas (shadcn Tabs). Radix solo monta la pestaña activa, así que cada
 * historial consulta su servicio al abrirse (ADR-10), no en el polling.
 */
export function History({
  recipes,
  recipeNames,
  onStart,
  tab,
  onTabChange,
  ordersFilter,
}: HistoryProps) {
  return (
    <Card>
      <Tabs value={tab} onValueChange={(value) => onTabChange(value as HistoryTab)}>
        <TabsList aria-label="Historiales">
          <TabsTrigger value="purchases">Compras</TabsTrigger>
          <TabsTrigger value="orders">Pedidos</TabsTrigger>
          <TabsTrigger value="recipes">Recetas</TabsTrigger>
        </TabsList>
        <TabsContent value="purchases">
          <PurchasesTab />
        </TabsContent>
        <TabsContent value="orders">
          <OrdersTab
            // La clave reinicia el filtro cada vez que el kanban lo pide.
            key={ordersFilter?.nonce ?? 0}
            recipeNames={recipeNames}
            onStart={onStart}
            {...(ordersFilter ? { initialQuery: ordersFilter.query } : {})}
          />
        </TabsContent>
        <TabsContent value="recipes">
          <DataTable
            resource={recipes}
            columns={recipeColumns}
            rowKey={(r) => r.id}
            filename="recetas.csv"
            empty={<EmptyState message="El catálogo de recetas está vacío." />}
          />
        </TabsContent>
      </Tabs>
    </Card>
  );
}
