import { useState, type ReactNode } from "react";
import { downloadCsv, toCsv } from "../lib/csv";
import { filterRows, paginate, type Column, type Page } from "../lib/table";
import type { Resource } from "../hooks";
import { EmptyState } from "./EmptyState";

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
  note?: string;
}

interface PagerProps {
  page: Page<unknown>;
  note?: string;
  onPage: (page: number) => void;
}

function Pager({ page, note, onPage }: PagerProps) {
  return (
    <div className="pager">
      <span>
        {page.total} {page.total === 1 ? "fila" : "filas"}
        {note ? ` · ${note}` : ""}
      </span>
      <button
        type="button"
        className="button secondary"
        disabled={page.page <= 1}
        onClick={() => onPage(page.page - 1)}
      >
        Anterior
      </button>
      <span>
        {page.page} de {page.pageCount}
      </span>
      <button
        type="button"
        className="button secondary"
        disabled={page.page >= page.pageCount}
        onClick={() => onPage(page.page + 1)}
      >
        Siguiente
      </button>
    </div>
  );
}

interface TableProps<T> {
  rows: T[];
  columns: TableColumn<T>[];
  rowKey: (row: T) => string | number;
}

function Table<T>({ rows, columns, rowKey }: TableProps<T>) {
  return (
    <div className="table-scroll">
      <table>
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c.key} scope="col">
                {c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={rowKey(row)}>
              {columns.map((c) => (
                <td key={c.key}>{c.render ? c.render(row) : c.value(row)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Historial con filtro, paginación de a 10 y CSV de lo filtrado (PLANNING §6). */
export function DataTable<T>({
  resource,
  columns,
  rowKey,
  filename,
  empty,
  note,
}: DataTableProps<T>) {
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const rows = resource.data ?? [];
  const filtered = filterRows(rows, columns, query);
  const current = paginate(filtered, page);

  return (
    <div className="table-block">
      <div className="toolbar">
        <input
          type="search"
          placeholder="Filtrar…"
          aria-label="Filtrar"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setPage(1);
          }}
        />
        <button type="button" className="button secondary" onClick={resource.reload}>
          {resource.loading ? "Cargando…" : "Actualizar"}
        </button>
        <button
          type="button"
          className="button secondary"
          disabled={filtered.length === 0}
          onClick={() => downloadCsv(filename, toCsv(filtered, columns))}
        >
          Exportar CSV
        </button>
      </div>
      {resource.error && <p className="banner">{resource.error}</p>}
      {rows.length === 0 ? (
        resource.loading ? (
          <p className="muted">Cargando…</p>
        ) : (
          empty
        )
      ) : filtered.length === 0 ? (
        <EmptyState
          message={`Ningún resultado para “${query}”.`}
          actionLabel="Limpiar filtro"
          onAction={() => setQuery("")}
        />
      ) : (
        <>
          <Table rows={current.rows} columns={columns} rowKey={rowKey} />
          <Pager page={current} note={note} onPage={setPage} />
        </>
      )}
    </div>
  );
}
