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

const stub = createServer((req, res) => {
  seenAuth.push(String(req.headers.authorization ?? ""));
  const url = new URL(req.url ?? "/", "http://stub");
  res.setHeader("Content-Type", "application/json");

  if (url.pathname === "/contacts/search" && req.method === "POST") {
    res.end(JSON.stringify({
      contacts: [
        {
          id: "c1", locationId: LOC, firstName: "Margot", lastName: "Gonzalez",
          contactName: "Margot Gonzalez", dateAdded: new Date(Date.now() - 3600_000).toISOString(),
          source: "Facebook", type: "lead",
        },
        {
          id: "c2", locationId: LOC, firstName: "Taller", lastName: "Ejemplo",
          dateAdded: new Date(Date.now() - 2 * 3600_000).toISOString(),
          source: "Web chat", type: "lead",
        },
      ],
      total: 2,
    }));
    return;
  }
  if (url.pathname === "/conversations/search") {
    const now = Date.now();
    res.end(JSON.stringify({
      conversations: [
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
      ],
    }));
    return;
  }
  if (url.pathname === "/calendars/") {
    res.end(JSON.stringify({
      calendars: [{ id: "EWXMubZdAHCIfjGaZt2v", name: "Diagnóstico con el Arquitecto", locationId: LOC, isActive: true }],
    }));
    return;
  }
  if (url.pathname === "/calendars/events") {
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
    leads.length === 2 && leads[0].name === "Margot Gonzalez" && leads[0].channel === "Facebook" && leads[0].status === "lead",
    JSON.stringify(leads[0]));

  const convs = await provider.listRecentConversations("cfsif", { limit: 10, onlyWaiting: false });
  const byName = Object.fromEntries(convs.map((c) => [c.contactName, c]));
  check("conversación del empleado detectada (outbound sin marca manual)",
    byName["Margot Gonzalez"]?.answeredBy === "employee" && byName["Margot Gonzalez"]?.channel === "Facebook");
  check("conversación en espera detectada (inbound, 30 min)",
    byName["Cliente Espera"]?.answeredBy === "waiting" && byName["Cliente Espera"]?.waitingMinutes === 30);
  check("conversación humana detectada (lastManualMessageDate = lastMessageDate)",
    byName["Cliente Humano"]?.answeredBy === "human");
  const waiting = await provider.listRecentConversations("cfsif", { limit: 10, onlyWaiting: true });
  check("onlyWaiting filtra a 1", waiting.length === 1 && waiting[0].contactName === "Cliente Espera");

  const appts = await provider.listAppointments("cfsif", { range: "next_7_days" });
  check("citas mapeadas (cliente, servicio = nombre del calendario, estado)",
    appts.length === 1 && appts[0].clientName === "Margot Gonzalez" &&
    appts[0].service === "Diagnóstico con el Arquitecto" && appts[0].status === "confirmed",
    JSON.stringify(appts[0]));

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
