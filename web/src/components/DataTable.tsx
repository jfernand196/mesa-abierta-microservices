import { ChevronLeft, ChevronRight, Download, Search } from "lucide-react";
import { useState, type ReactNode } from "react";
import type { Resource } from "../hooks";
import { downloadCsv, toCsv } from "../lib/csv";
import { countLabel, filterRows, paginate, type Column, type Page } from "../lib/table";
import { EmptyState } from "./EmptyState";
import { Button } from "./ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "./ui/table";

export interface TableColumn<T> extends Column<T> {
  /** Celda para la pantalla; sin ella se muestra `value`. */
  render?: (row: T) => ReactNode;
}

interface DataTableProps<T> {
  resource: Resource<T[]>;
  columns: TableColumn<T>[];
  rowKey: (row: T) => string | number;
  filename: string;
  empty: ReactNode;
  /** Cómo se llaman las filas: "intento", "intentos". */
  noun: readonly [singular: string, plural: string];
  /** Máximo que trae el servidor; al alcanzarlo, el conteo avisa que son los últimos. */
  limit?: number;
  /** Texto sobre la tabla, calculado con las filas que deja el filtro. */
  summary?: (rows: T[]) => string;
  /** Etiquetas de filtros activos (p. ej. "Estado: Entregado"), debajo de la búsqueda. */
  filters?: ReactNode | undefined;
  /** Aviso sobre la tabla, p. ej. que solo se muestran los últimos 100 pedidos. */
  notice?: string | undefined;
}

interface PagerProps {
  page: Page<unknown>;
  label: string;
  onPage: (page: number) => void;
}

function Pager({ page, label, onPage }: PagerProps) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm text-gray-600">
      <span className="mr-auto">{label}</span>
      <Button variant="ghost" disabled={page.page <= 1} onClick={() => onPage(page.page - 1)}>
        <ChevronLeft aria-hidden="true" /> Anterior
      </Button>
      <span className="tabular-nums">
        {page.page} de {page.pageCount}
      </span>
      <Button
        variant="ghost"
        disabled={page.page >= page.pageCount}
        onClick={() => onPage(page.page + 1)}
      >
        Siguiente <ChevronRight aria-hidden="true" />
      </Button>
    </div>
  );
}

type RowsProps<T> = Pick<DataTableProps<T>, "columns" | "rowKey"> & { rows: T[] };

function Rows<T>({ rows, columns, rowKey }: RowsProps<T>) {
  return (
    <Table>
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          {columns.map((c) => (
            <TableHead key={c.key} scope="col">
              {c.header}
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => (
          <TableRow key={rowKey(row)}>
            {columns.map((c) => (
              <TableCell key={c.key}>{c.render ? c.render(row) : c.value(row)}</TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

interface ToolbarProps {
  query: string;
  onQuery: (query: string) => void;
  onExport?: () => void;
}

function Toolbar({ query, onQuery, onExport }: ToolbarProps) {
  return (
    <div className="flex flex-wrap gap-2">
      <label className="relative min-w-48 flex-1">
        <span className="sr-only">Filtrar</span>
        <Search
          className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-gray-500"
          aria-hidden="true"
        />
        <input
          type="search"
          placeholder="Filtrar…"
          value={query}
          onChange={(e) => onQuery(e.target.value)}
          className="min-h-11 w-full rounded-lg border border-gray-300 pr-3 pl-9 text-sm"
        />
      </label>
      <Button disabled={!onExport} onClick={onExport}>
        <Download aria-hidden="true" /> Exportar CSV
      </Button>
    </div>
  );
}

function Overview({
  notice,
  summary,
}: {
  notice?: string | undefined;
  summary?: string | undefined;
}) {
  return (
    <>
      {notice && <p className="text-sm text-gray-600">{notice}</p>}
      {summary && <p className="text-sm font-medium text-gray-700 tabular-nums">{summary}</p>}
    </>
  );
}

const LOADING = <p className="py-10 text-center text-sm text-gray-500">Cargando…</p>;

/** Historial con filtro, paginación de a 10 y CSV de lo filtrado (PLANNING §6). */
export function DataTable<T>({
  resource,
  columns,
  rowKey,
  filename,
  empty,
  noun,
  limit,
  summary,
  filters,
  notice,
}: DataTableProps<T>) {
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const rows = resource.data ?? [];
  const filtered = filterRows(rows, columns, query);
  const current = paginate(filtered, page);
  const label = countLabel({ shown: filtered.length, loaded: rows.length, limit, noun });

  let body: ReactNode;
  if (rows.length === 0) {
    body = resource.loading ? LOADING : empty;
  } else if (filtered.length === 0) {
    body = (
      <EmptyState
        message={`Ningún resultado para “${query}”.`}
        actionLabel="Limpiar filtro"
        onAction={() => setQuery("")}
      />
    );
  } else {
    body = (
      <>
        <Overview notice={notice} summary={summary?.(filtered)} />
        <Rows rows={current.rows} columns={columns} rowKey={rowKey} />
        <Pager page={current} label={label} onPage={setPage} />
      </>
    );
  }

  return (
    <div className="grid gap-4">
      <Toolbar
        query={query}
        onQuery={(q) => {
          setQuery(q);
          setPage(1);
        }}
        {...(filtered.length > 0
          ? { onExport: () => downloadCsv(filename, toCsv(filtered, columns)) }
          : {})}
      />
      {filters}
      {resource.error && (
        <p className="rounded-lg bg-out-50 px-3 py-2 text-sm text-out-700">{resource.error}</p>
      )}
      {body}
    </div>
  );
}
