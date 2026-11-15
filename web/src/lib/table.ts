/** Columna de una tabla de historial: el mismo texto se muestra, se filtra y se exporta. */
export interface Column<T> {
  key: string;
  header: string;
  value: (row: T) => string | number;
}

export const PAGE_SIZE = 10;

export interface Page<T> {
  rows: T[];
  /** Página mostrada, 1-based y dentro del rango aunque se pida otra. */
  page: number;
  pageCount: number;
  total: number;
}

/** Filas que contienen el texto en alguna columna, sin distinguir mayúsculas ni tildes. */
export function filterRows<T>(
  rows: readonly T[],
  columns: readonly Column<T>[],
  query: string,
): T[] {
  const needle = normalize(query.trim());
  if (!needle) return [...rows];
  return rows.filter((row) =>
    columns.some((c) => normalize(String(c.value(row))).includes(needle)),
  );
}

export function paginate<T>(rows: readonly T[], page: number, size = PAGE_SIZE): Page<T> {
  const pageCount = Math.max(1, Math.ceil(rows.length / size));
  const current = Math.min(Math.max(1, Math.trunc(page) || 1), pageCount);
  const start = (current - 1) * size;
  return { rows: rows.slice(start, start + size), page: current, pageCount, total: rows.length };
}

function normalize(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
}
