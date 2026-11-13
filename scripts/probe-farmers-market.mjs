// scripts/probe-farmers-market.mjs
// Uso: node scripts/probe-farmers-market.mjs 30
const URL = "https://recruitment.alegra.com/api/farmers-market/buy";
const N = Number(process.argv[2] ?? 30);

async function buy(ingredient) {
  const t0 = performance.now();
  try {
    const res = await fetch(`${URL}?ingredient=${ingredient}`, {
      signal: AbortSignal.timeout(5000),
    });
    const body = await res.json().catch(() => null);
    return {
      status: res.status,
      qty: body?.quantitySold ?? null,
      ms: Math.round(performance.now() - t0),
    };
  } catch (e) {
    return { status: "ERR", qty: null, ms: Math.round(performance.now() - t0), error: e.name };
  }
}

// 1) Casos borde
console.log("ingrediente inválido:", await buy("banana"));
const post = await fetch(`${URL}?ingredient=tomato`, { method: "POST" }).catch((e) => ({
  status: e.name,
}));
console.log("POST:", post.status);

// 2) N llamadas en paralelo
const results = await Promise.all(Array.from({ length: N }, () => buy("tomato")));
const byStatus = Object.groupBy(results, (r) => String(r.status));
const qtys = results.filter((r) => r.status === 200).map((r) => r.qty);
const ms = results.map((r) => r.ms).sort((a, b) => a - b);

console.log({
  total: N,
  statuses: Object.fromEntries(Object.entries(byStatus).map(([k, v]) => [k, v.length])),
  zeros: qtys.filter((q) => q === 0).length,
  min: Math.min(...qtys),
  max: Math.max(...qtys),
  avg: (qtys.reduce((a, b) => a + b, 0) / qtys.length).toFixed(2),
  p50ms: ms[Math.floor(N * 0.5)],
  p95ms: ms[Math.floor(N * 0.95)],
});
