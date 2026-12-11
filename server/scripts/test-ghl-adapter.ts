/**
 * Prueba del adaptador real de HighLevel (HybridDataProvider → GhlClient)
 * contra un STUB HTTP que reproduce las formas REALES de la API v2,
 * capturadas en vivo de la ubicación CFSIF vía el conector de la casa
 * (conversations/search, calendars, contacts/search — 2026-12-01).
 *
 * Lo que prueba: URLs, headers, y sobre todo el MAPEO de campos a las
 * interfaces de las tools. Lo que NO prueba: la red ni la credencial real
 * (el token de ubicación lo custodia la Connector Platform; ver FASE-1.md).
 *
 * Uso:  npx tsx scripts/test-ghl-adapter.ts
 */
import { createServer } from "node:http";
import { HybridDataProvider } from "../src/data/ghl-provider.js";
import { InMemoryHouseStore } from "../src/data/house-store.js";
import { SampleDataProvider } from "../src/data/sample-provider.js";

const LOC = "UXymvK0RPNvxAukFreXr";
const seenAuth: string[] = [];

const CONTACTS = [
  {
    id: "c1", firstName: "Margot", lastName: "Gonzalez",
    contactName: "Margot Gonzalez", dateAdded: new Date(Date.now() - 3600_000).toISOString(),
    source: "Facebook", type: "lead",
  },
  {
    id: "c2", firstName: "Taller", lastName: "Ejemplo",
    dateAdded: new Date(Date.now() - 2 * 3600_000).toISOString(),
    source: "Web chat", type: "lead",
  },
  {
    id: "c3", firstName: "Clínica", lastName: "Tercera",
    contactName: "Clínica Tercera", dateAdded: new Date(Date.now() - 3 * 3600_000).toISOString(),
    source: "Instagram", type: "lead",
  },
];

const stub = createServer((req, res) => {
  seenAuth.push(String(req.headers.authorization ?? ""));
  const url = new URL(req.url ?? "/", "http://stub");
  res.setHeader("Content-Type", "application/json");

  if (url.pathname === "/contacts/search" && req.method === "POST") {
    // Formas verificadas contra la API real el 2026-12-11: el filtro de
    // fecha válido es operator "range" con value {gte, lte} en epoch ms
    // (">=" → 422, "gte" → 422 para dateAdded); pagina con
    // searchAfter=[dateAddedMs, id] y el total es el del CRITERIO.
    let raw = "";
    req.on("data", (ch) => (raw += ch));
    req.on("end", () => {
      const body = JSON.parse(raw || "{}") as {
        pageLimit?: number;
        searchAfter?: [number, string];
        filters?: { field: string; operator: string; value: unknown }[];
      };
      let rows = CONTACTS.map((c) => ({ ...c, locationId: LOC }));
      const dateFilter = (body.filters ?? []).find((f) => f.field === "dateAdded");
      if (dateFilter) {
        const v = dateFilter.value as { gte?: number; lte?: number } | null;
        if (dateFilter.operator !== "range" || !v || typeof v.gte !== "number" || typeof v.lte !== "number") {
          res.statusCode = 422;
          res.end(JSON.stringify({ message: ["Invalid Operator or value for field date_added (stub fiel a la API real)"], error: "Unprocessable Entity", statusCode: 422 }));
          return;
        }
        rows = rows.filter((c) => {
          const ms = Date.parse(c.dateAdded);
          return ms >= (v.gte as number) && ms <= (v.lte as number);
        });
      }
      const total = rows.length;
      if (body.searchAfter) {
        const idx = rows.findIndex((c) => c.id === body.searchAfter![1]);
        rows = idx >= 0 ? rows.slice(idx + 1) : [];
      }
      const limit = body.pageLimit ?? rows.length;
      res.end(JSON.stringify({ contacts: rows.slice(0, limit), total }));
    });
    return;
  }
  if (url.pathname === "/conversations/search") {
    const now = Date.now();
    const all = [
        {
          id: "conv1", contactId: "c1", contactName: "Margot Gonzalez",
          lastMessageBody: "«¡Hola, Margot! Gracias por escribirnos 😊 Soy Sofify…»",
          lastMessageDate: now - 600_000,
          lastMessageDirection: "outbound",
          lastMessageType: "TYPE_FACEBOOK",
          lastManualMessageDate: now - 900_000, // anterior → respondió el empleado
          unreadCount: 0,
        },
        {
          id: "conv2", contactId: "c9", contactName: "Cliente Espera",
          lastMessageBody: "¿Cuánto cuesta?",
          lastMessageDate: now - 30 * 60000,
          lastMessageDirection: "inbound",
          lastMessageType: "TYPE_WHATSAPP",
          lastManualMessageDate: now - 3600_000,
          unreadCount: 1,
        },
        {
          id: "conv3", contactId: "c8", contactName: "Cliente Humano",
          lastMessageBody: "Perfecto, te llamo mañana",
          lastMessageDate: now - 120_000,
          lastMessageDirection: "outbound",
          lastMessageType: "TYPE_SMS",
          lastManualMessageDate: now - 120_000, // igual → fue manual/humano
          unreadCount: 0,
        },
    ];
    // Verificado contra la API real el 2026-12-11: pagina con
    // startAfterDate (epoch ms, estrictamente anterior en orden desc) y
    // da total; startAfterId es IGNORADO por la API (no se reproduce).
    // La API ordena por lastMessageDate DESC: el stub ordena igual (el
    // arreglo de fixtures NO está en orden de fecha a propósito).
    let rows = [...all].sort((a, b) => b.lastMessageDate - a.lastMessageDate);
    const afterDate = Number(url.searchParams.get("startAfterDate") ?? "");
    if (Number.isFinite(afterDate) && afterDate > 0) {
      rows = rows.filter((c) => c.lastMessageDate < afterDate);
    }
    const limit = Number(url.searchParams.get("limit") ?? rows.length);
    res.end(JSON.stringify({ conversations: rows.slice(0, limit), total: all.length }));
    return;
  }
  if (url.pathname === "/calendars/") {
    res.end(JSON.stringify({
      calendars: [{ id: "EWXMubZdAHCIfjGaZt2v", name: "Diagnóstico con el Arquitecto", locationId: LOC, isActive: true }],
    }));
    return;
  }
  if (url.pathname === "/calendars/events") {
    // La API real exige startTime/endTime en epoch ms: con ISO → 422
    // (verificado el 2026-12-11; el stub lo reproduce tal cual).
    const st = url.searchParams.get("startTime") ?? "";
    const en = url.searchParams.get("endTime") ?? "";
    if (!/^\d+$/.test(st) || !/^\d+$/.test(en)) {
      res.statusCode = 422;
      res.end(JSON.stringify({ message: ["startTime must be epoch milliseconds, e.g. 1680373800000", "endTime must be epoch milliseconds, e.g. 1680373800000"], error: "Unprocessable Entity", statusCode: 422 }));
      return;
    }
    res.end(JSON.stringify({
      events: [
        {
          id: "ev1", calendarId: "EWXMubZdAHCIfjGaZt2v", contactId: "c1",
          title: "Margot Gonzalez",
          startTime: new Date(Date.now() + 86400_000).toISOString(),
          appointmentStatus: "confirmed",
        },
      ],
    }));
    return;
  }
  res.statusCode = 404;
  res.end(JSON.stringify({ message: "not found" }));
});

let failures = 0;
const check = (name: string, ok: boolean, detail = "") => {
  if (!ok) failures++;
  console.log(`${ok ? "✅" : "❌"} ${name}${detail ? ` — ${detail}` : ""}`);
};

await new Promise<void>((r) => stub.listen(0, r));
const port = (stub.address() as { port: number }).port;

try {
  const provider = new HybridDataProvider({
    tenantLocations: new Map([["cfsif", LOC]]),
    ghlAccessTokenFor: (t) => (t === "cfsif" ? "token-de-prueba-stub" : undefined),
    ghlBaseUrl: `http://127.0.0.1:${port}`,
    house: new InMemoryHouseStore(),
    fallback: new SampleDataProvider(),
  });

  check("dataSource: CRM = live, casa = house-store",
    provider.dataSourceFor("cfsif", "list_recent_leads") === "live" &&
    provider.dataSourceFor("cfsif", "get_minutes_usage") === "house-store");

  const leads = await provider.listRecentLeads("cfsif", { limit: 10, days: 30 });
  check("leads mapeados (nombre, canal, estado)",
    leads.items.length === 3 && leads.items[0].name === "Margot Gonzalez" && leads.items[0].channel === "Facebook" && leads.items[0].status === "lead",
    JSON.stringify(leads.items[0]));
  check("leads: total real de la API (3) y sin cursor con limit amplio",
    leads.total === 3 && leads.nextCursor === null);

  // Paginación por cursor de leads (searchAfter), página a página.
  const lp1 = await provider.listRecentLeads("cfsif", { limit: 2, days: 30 });
  check("leads pág. 1: 2 items, total 3, hay cursor",
    lp1.items.length === 2 && lp1.total === 3 && typeof lp1.nextCursor === "string");
  const lp2 = await provider.listRecentLeads("cfsif", { limit: 2, days: 30, cursor: lp1.nextCursor ?? undefined });
  check("leads pág. 2: 1 item (Clínica Tercera), total 3, sin cursor",
    lp2.items.length === 1 && lp2.items[0].name === "Clínica Tercera" && lp2.total === 3 && lp2.nextCursor === null);
  const leadsSinRepetir = new Set([...lp1.items, ...lp2.items].map((l) => l.name));
  check("leads: las páginas no se repiten y cubren el total", leadsSinRepetir.size === 3);

  const convs = await provider.listRecentConversations("cfsif", { limit: 10, onlyWaiting: false });
  const byName = Object.fromEntries(convs.items.map((c) => [c.contactName, c]));
  check("conversación del empleado detectada (outbound sin marca manual)",
    byName["Margot Gonzalez"]?.answeredBy === "employee" && byName["Margot Gonzalez"]?.channel === "Facebook");
  check("conversación en espera detectada (inbound, 30 min)",
    byName["Cliente Espera"]?.answeredBy === "waiting" && byName["Cliente Espera"]?.waitingMinutes === 30);
  check("conversación humana detectada (lastManualMessageDate = lastMessageDate)",
    byName["Cliente Humano"]?.answeredBy === "human");
  check("conversaciones: total pasado de la API (3)",
    convs.total === 3 && convs.nextCursor === null);

  // Paginación por cursor de conversaciones (startAfterDate).
  const cp1 = await provider.listRecentConversations("cfsif", { limit: 2, onlyWaiting: false });
  check("conversaciones pág. 1: 2 items, total 3, hay cursor",
    cp1.items.length === 2 && cp1.total === 3 && typeof cp1.nextCursor === "string");
  const cp2 = await provider.listRecentConversations("cfsif", { limit: 2, onlyWaiting: false, cursor: cp1.nextCursor ?? undefined });
  check("conversaciones pág. 2: 1 item (Cliente Espera, la más antigua), sin cursor ni repetidos",
    cp2.items.length === 1 && cp2.items[0].contactName === "Cliente Espera" && cp2.nextCursor === null &&
    ![...cp1.items].some((c) => c.contactName === cp2.items[0].contactName));

  const waiting = await provider.listRecentConversations("cfsif", { limit: 10, onlyWaiting: true });
  check("onlyWaiting filtra a 1", waiting.items.length === 1 && waiting.items[0].contactName === "Cliente Espera");
  check("onlyWaiting: total NO disponible (null, no inventado) y sin cursor al agotarse el flujo",
    waiting.total === null && waiting.nextCursor === null);

  const appts = await provider.listAppointments("cfsif", { range: "next_7_days", limit: 100 });
  check("citas mapeadas (cliente, servicio = nombre del calendario, estado)",
    appts.items.length === 1 && appts.items[0].clientName === "Margot Gonzalez" &&
    appts.items[0].service === "Diagnóstico con el Arquitecto" && appts.items[0].status === "confirmed",
    JSON.stringify(appts.items[0]));
  check("citas: total = conteo real del rango (1), sin cursor",
    appts.total === 1 && appts.nextCursor === null);

  check("todas las llamadas llevaron el Bearer del tenant (nunca sale del adaptador)",
    seenAuth.length >= 4 && seenAuth.every((a) => a === "Bearer token-de-prueba-stub"),
    `${seenAuth.length} llamadas`);

  const house = await provider.getDeploymentStatus("cfsif");
  check("datos de la casa siguen saliendo de su almacén (etapa 7 Monitor)",
    house.currentStage === 7 && house.currentStageName === "Monitor");
} finally {
  stub.close();
}

console.log(failures === 0 ? "\nRESULTADO: adaptador GHL ✅" : `\nRESULTADO: ${failures} FALLOS ❌`);
process.exit(failures === 0 ? 0 : 1);
