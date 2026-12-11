/**
 * Prueba de la Fase 1.1 (DISENO.md §10): paginación por cursor + totales
 * en las tres tools de lista, sobre el proveedor de EJEMPLO (fixtures) y
 * sobre el híbrido en el caso "tenant registrado sin token".
 *
 * Lo que prueba:
 *  - Recorrer TODAS las páginas con nextCursor reproduce la lista completa
 *    sin repetir registros, y el `total` es constante y correcto.
 *  - `data` histórica no cambia: la página trae los mismos items que el
 *    corte sin paginar.
 *  - Un cursor corrupto o de OTRA lista se rechaza con error (no cae en
 *    silencio a la primera página).
 *  - Tenant real registrado pero sin token: items vacíos y total=null
 *    (no disponible), jamás un 0 inventado ni el fixture de otro tenant.
 *
 * Uso:  npx tsx scripts/test-pagination.ts
 */
import { HybridDataProvider } from "../src/data/ghl-provider.js";
import { InMemoryHouseStore } from "../src/data/house-store.js";
import type { ListPage } from "../src/data/provider.js";
import { SampleDataProvider } from "../src/data/sample-provider.js";

let failures = 0;
const check = (name: string, ok: boolean, detail = "") => {
  if (!ok) failures++;
  console.log(`${ok ? "✅" : "❌"} ${name}${detail ? ` — ${detail}` : ""}`);
};

async function drain<T>(
  fetchPage: (cursor?: string) => Promise<ListPage<T>>,
): Promise<{ all: T[]; totals: (number | null)[]; pages: number }> {
  const all: T[] = [];
  const totals: (number | null)[] = [];
  let cursor: string | undefined;
  let pages = 0;
  for (let i = 0; i < 20; i++) {
    const page = await fetchPage(cursor);
    pages++;
    all.push(...page.items);
    totals.push(page.total);
    if (page.nextCursor === null) break;
    cursor = page.nextCursor;
  }
  return { all, totals, pages };
}

const sample = new SampleDataProvider();

// ── Leads del tenant cero: 4 en el fixture, todos dentro de 30 días ──────
{
  const full = await sample.listRecentLeads("cfsif", { limit: 50, days: 30 });
  const { all, totals, pages } = await drain((cursor) =>
    sample.listRecentLeads("cfsif", { limit: 3, days: 30, cursor }),
  );
  check("leads sample: recorrer páginas = lista completa, sin repetir",
    pages === 2 && all.length === full.items.length &&
    new Set(all.map((l) => l.name)).size === all.length &&
    JSON.stringify(all) === JSON.stringify(full.items));
  check("leads sample: total constante y real en cada página",
    totals.every((t) => t === full.items.length) && full.total === full.items.length);
}

// ── Conversaciones: 3 en el fixture ──────────────────────────────────────
{
  const full = await sample.listRecentConversations("cfsif", { limit: 50, onlyWaiting: false });
  const { all, totals, pages } = await drain((cursor) =>
    sample.listRecentConversations("cfsif", { limit: 2, onlyWaiting: false, cursor }),
  );
  check("conversaciones sample: 2 páginas, unión = completa",
    pages === 2 && all.length === 3 && totals.every((t) => t === 3) &&
    JSON.stringify(all) === JSON.stringify(full.items));
  const waiting = await sample.listRecentConversations("cfsif", { limit: 50, onlyWaiting: true });
  check("conversaciones sample onlyWaiting: 0 en el fixture del tenant cero, total 0 real",
    waiting.items.length === 0 && waiting.total === 0 && waiting.nextCursor === null);
}

// ── Citas: 3 dentro de next_7_days en el fixture ─────────────────────────
{
  const full = await sample.listAppointments("cfsif", { range: "next_7_days", limit: 200 });
  const { all, totals, pages } = await drain((cursor) =>
    sample.listAppointments("cfsif", { range: "next_7_days", limit: 1, cursor }),
  );
  check("citas sample: página a página (limit 1), unión = completa, total real",
    all.length >= 2 && pages === all.length && all.length === full.items.length &&
    totals.every((t) => t === full.total) &&
    JSON.stringify(all) === JSON.stringify(full.items));
}

// ── Cursores inválidos: error, nunca primera página en silencio ─────────
{
  let threw = 0;
  try { await sample.listRecentLeads("cfsif", { limit: 5, days: 30, cursor: "no-es-un-cursor" }); } catch { threw++; }
  const convPage = await sample.listRecentConversations("cfsif", { limit: 1, onlyWaiting: false });
  try {
    await sample.listRecentLeads("cfsif", { limit: 5, days: 30, cursor: convPage.nextCursor ?? undefined });
  } catch { threw++; }
  try {
    await sample.listAppointments("cfsif", { range: "next_7_days", limit: 5, cursor: convPage.nextCursor ?? undefined });
  } catch { threw++; }
  check("cursor corrupto y cursor de otra lista se rechazan con error", threw === 3, `${threw}/3`);
}

// ── Híbrido: tenant registrado SIN token → vacío honesto ────────────────
{
  const hybrid = new HybridDataProvider({
    tenantLocations: new Map([["cliente-pendiente", "LOC-SIN-TOKEN"]]),
    ghlAccessTokenFor: () => undefined,
    ghlBaseUrl: "http://127.0.0.1:1",
    house: new InMemoryHouseStore(),
    fallback: new SampleDataProvider(),
  });
  const leads = await hybrid.listRecentLeads("cliente-pendiente", { limit: 10, days: 30 });
  const convs = await hybrid.listRecentConversations("cliente-pendiente", { limit: 10, onlyWaiting: false });
  const appts = await hybrid.listAppointments("cliente-pendiente", { range: "next_7_days", limit: 10 });
  check("tenant sin token: listas vacías con total=null (no disponible), sin datos de otro tenant",
    leads.items.length === 0 && leads.total === null && leads.nextCursor === null &&
    convs.items.length === 0 && convs.total === null &&
    appts.items.length === 0 && appts.total === null);
}

console.log(failures === 0 ? "\nRESULTADO: paginación Fase 1.1 ✅" : `\nRESULTADO: ${failures} FALLOS ❌`);
process.exit(failures === 0 ? 0 : 1);
