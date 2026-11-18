import type { Order, OrderStatus, Purchase, Recipe } from "@alegra-free-lunch/shared/api";
import { X } from "lucide-react";
import { useState, type RefObject } from "react";
import { useResource, type HistoryTab, type OrdersFilter, type Resource } from "../hooks";
import { api, HISTORY_LIMIT } from "../lib/api";
import { formatDateTime, formatWhen, INGREDIENT_LABELS, shortId, STATUS_LABELS } from "../labels";
import { deliveryMs, ordersSummary, ordersTruncationNote, purchasesSummary } from "../lib/summary";
import { formatDuration } from "../lib/time";
import { cn } from "../lib/utils";
import { DataTable, type TableColumn } from "./DataTable";
import { EmptyState } from "./EmptyState";
import { StatusBadge } from "./StatusBadge";
import { Button } from "./ui/button";
import { Card } from "./Card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./ui/tabs";

const purchaseColumns: TableColumn<Purchase>[] = [
  {
    key: "createdAt",
    header: "Fecha",
    // El CSV y el filtro usan la fecha completa; la pantalla, la hora si es de hoy.
    value: (p) => formatDateTime(p.createdAt),
    render: (p) => formatWhen(p.createdAt),
  },
  { key: "ingredient", header: "Ingrediente", value: (p) => INGREDIENT_LABELS[p.ingredient] },
  { key: "requested", header: "Solicitado", value: (p) => p.requested },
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
  { key: "orderId", header: "N.º", value: (p) => p.orderId, render: (p) => shortId(p.orderId) },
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
      noun={["intento", "intentos"]}
      limit={HISTORY_LIMIT}
      summary={purchasesSummary}
      empty={
        <EmptyState message="Aún no hay compras. La plaza de mercado compra cuando a la bodega le falta un ingrediente." />
      }
    />
  );
}

interface OrdersTabProps {
  recipeNames: Map<string, string>;
  onStart: () => void;
  /** Estado con el que arranca el filtro; el gerente lo quita con la etiqueta. */
  initialStatus?: OrderStatus | undefined;
  /** Total real de pedidos (tablero), para avisar si el historial trae menos. */
  total?: number | undefined;
}

function OrdersTab({ recipeNames, onStart, initialStatus, total }: OrdersTabProps) {
  const [status, setStatus] = useState(initialStatus);
  const resource = useResource(api.orders);
  const { data } = resource;
  // El estado filtra antes de la tabla: el resumen, la paginación y el CSV lo reflejan.
  const view: Resource<Order[]> =
    status && data ? { ...resource, data: data.filter((o) => o.status === status) } : resource;

  const clearStatus = () => setStatus(undefined);
  const empty = status ? (
    <EmptyState
      message={`No hay pedidos con estado “${STATUS_LABELS[status]}”.`}
      actionLabel="Quitar filtro"
      onAction={clearStatus}
    />
  ) : (
    <EmptyState
      message="Aún no hay pedidos. ¡Pide tu primer lote!"
      actionLabel="Pedir platos"
      onAction={onStart}
    />
  );

  return (
    <DataTable
      resource={view}
      columns={orderColumns(recipeNames)}
      rowKey={(o) => o.id}
      filename="pedidos.csv"
      noun={["pedido", "pedidos"]}
      limit={HISTORY_LIMIT}
      summary={ordersSummary}
      notice={ordersTruncationNote(data?.length ?? 0, total)}
      filters={
        status ? (
          <Button
            variant="outline"
            onClick={clearStatus}
            aria-label={`Quitar el filtro Estado: ${STATUS_LABELS[status]}`}
            className="min-h-9 w-fit px-3"
          >
            Estado: {STATUS_LABELS[status]} <X aria-hidden="true" />
          </Button>
        ) : undefined
      }
      empty={empty}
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
  /** Total real de pedidos, del tablero. */
  ordersTotal?: number | undefined;
  /** Contenedor y título, para desplazar la pantalla, resaltar y mover el foco al saltar. */
  sectionRef: RefObject<HTMLDivElement | null>;
  titleRef: RefObject<HTMLHeadingElement | null>;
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
  ordersTotal,
  sectionRef,
  titleRef,
}: HistoryProps) {
  return (
    // Tras el primer salto crece hasta una pantalla: así el encabezado puede quedar arriba.
    <div ref={sectionRef} className={cn("scroll-mt-4 rounded-2xl", ordersFilter && "min-h-dvh")}>
      <Card>
        <h2 ref={titleRef} tabIndex={-1} className="mb-3 text-base font-semibold outline-none">
          Historial
        </h2>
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
              initialStatus={ordersFilter?.status}
              total={ordersTotal}
            />
          </TabsContent>
          <TabsContent value="recipes">
            <DataTable
              resource={recipes}
              columns={recipeColumns}
              rowKey={(r) => r.id}
              filename="recetas.csv"
              noun={["receta", "recetas"]}
              empty={<EmptyState message="El catálogo de recetas está vacío." />}
            />
          </TabsContent>
        </Tabs>
      </Card>
    </div>
  );
}
