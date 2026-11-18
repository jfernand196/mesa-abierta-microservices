import { afterEach, describe, expect, it, vi } from "vitest";
import { parseQuantity } from "../src/lib/api";
import { toCsv } from "../src/lib/csv";
import { liveStatus } from "../src/lib/live";
import { cardAge, formatDuration } from "../src/lib/time";
import { startPolling, type PollerEnv } from "../src/lib/poller";
import { stockLevel } from "../src/lib/stock";
import { filterRows, paginate, type Column } from "../src/lib/table";

interface Row {
  name: string;
  qty: number;
}
const columns: Column<Row>[] = [
  { key: "name", header: "Nombre", value: (r) => r.name },
  { key: "qty", header: "Cantidad", value: (r) => r.qty },
];

describe("tablas de historial", () => {
  const rows: Row[] = Array.from({ length: 23 }, (_, i) => ({ name: `Limón ${i}`, qty: i }));

  it("filtra sin distinguir tildes y pagina de a 10", () => {
    const filtered = filterRows(rows, columns, "limon 1");
    expect(filtered.map((r) => r.qty)).toEqual([1, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19]);
    expect(paginate(filtered, 2)).toMatchObject({ page: 2, pageCount: 2, total: 11 });
    expect(paginate(filtered, 2).rows).toHaveLength(1);
  });

  it("una página fuera de rango se ajusta a la última", () => {
    expect(paginate(rows, 9)).toMatchObject({ page: 3, pageCount: 3 });
    expect(paginate([], 1)).toMatchObject({ page: 1, pageCount: 1, rows: [] });
  });
});

describe("toCsv", () => {
  it("escapa comas y comillas, y neutraliza fórmulas", () => {
    const csv = toCsv(
      [
        { name: 'Arroz, "chino"', qty: 2 },
        { name: "=HYPERLINK()", qty: -1 },
      ],
      columns,
    );
    expect(csv).toBe('Nombre,Cantidad\r\n"Arroz, ""chino""",2\r\n\'=HYPERLINK(),-1');
  });
});

describe("startPolling (ADR-06)", () => {
  afterEach(() => vi.useRealTimers());

  function fakeEnv() {
    vi.useFakeTimers();
    let hidden = false;
    let listener = () => {};
    const env: PollerEnv = {
      isHidden: () => hidden,
      onVisibilityChange: (l) => {
        listener = l;
        return () => {};
      },
      setTimeout: (fn, ms) => setTimeout(fn, ms) as unknown as number,
      clearTimeout: (id) => clearTimeout(id),
    };
    const setHidden = (value: boolean) => {
      hidden = value;
      listener();
    };
    return { env, setHidden };
  }

  it("consulta al empezar y cada 2 s", async () => {
    const { env } = fakeEnv();
    const task = vi.fn().mockResolvedValue(undefined);

    const stop = startPolling(task, 2000, env);
    await vi.advanceTimersByTimeAsync(4000);
    stop();
    await vi.advanceTimersByTimeAsync(4000);

    expect(task).toHaveBeenCalledTimes(3);
  });

  it("se pausa con la pestaña oculta y consulta de inmediato al volver", async () => {
    const { env, setHidden } = fakeEnv();
    const task = vi.fn().mockResolvedValue(undefined);
    startPolling(task, 2000, env);
    await vi.advanceTimersByTimeAsync(0);

    setHidden(true);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(task).toHaveBeenCalledTimes(1);

    setHidden(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(task).toHaveBeenCalledTimes(2);
  });
});

describe("parseQuantity", () => {
  it("acepta enteros de 1 a 500 y rechaza el resto", () => {
    expect(parseQuantity(" 3 ")).toBe(3);
    expect(parseQuantity("500")).toBe(500);
    expect(["0", "501", "2.5", "-1", "", "abc"].map(parseQuantity)).toEqual(Array(6).fill(null));
  });
});

describe("stockLevel", () => {
  it("con stock desde 3, poco stock en 1 y 2, agotado en 0", () => {
    expect([5, 3, 2, 1, 0].map(stockLevel)).toEqual(["ok", "ok", "low", "low", "out"]);
  });
});

describe("indicador en vivo", () => {
  it("cuenta los segundos desde la última consulta buena", () => {
    expect(liveStatus({ updatedAt: 10_000 }, 17_400)).toEqual({
      online: true,
      text: "Actualizado hace 7 s",
    });
  });

  it("pasa a sin conexión si falla el polling, aunque haya datos previos", () => {
    expect(liveStatus({ updatedAt: 10_000, error: "x" }, 12_000)).toEqual({
      online: false,
      text: "Sin conexión, reintentando...",
    });
  });
});

describe("tiempo relativo de las tarjetas", () => {
  const base = { createdAt: "2026-11-17T10:00:00.000Z", updatedAt: "2026-11-17T10:00:05.000Z" };

  it("activas: hace N s desde el último cambio", () => {
    const now = Date.parse("2026-11-17T10:00:17.000Z");
    expect(cardAge({ ...base, status: "BUYING", deliveredAt: null }, now)).toBe("hace 12 s");
  });

  it("entregadas: listo en lo que tardó el plato", () => {
    const delivered = {
      ...base,
      status: "DELIVERED" as const,
      deliveredAt: "2026-11-17T10:00:07.000Z",
    };
    expect(cardAge(delivered, Date.now())).toBe("listo en 7 s");
  });

  it("pasa a minutos y nunca es negativa", () => {
    expect(formatDuration(125_000)).toBe("2 min");
    expect(formatDuration(-5_000)).toBe("0 s");
  });
});
