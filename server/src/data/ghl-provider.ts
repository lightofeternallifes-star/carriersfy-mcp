import type { HouseStore } from "./house-store.js";
import {
  decodeConvsCursor,
  decodeLeadsCursor,
  decodeOffsetCursor,
  encodeConvsCursor,
  encodeLeadsCursor,
  encodeOffsetCursor,
} from "./pagination.js";
import type { SampleDataProvider } from "./sample-provider.js";
import type {
  Appointment,
  AppointmentRange,
  ConversationSummary,
  DataProvider,
  DataSourceLabel,
  Lead,
  ListPage,
  SourceAware,
} from "./provider.js";

/**
 * Proveedor de datos REAL contra la API de HighLevel (v2), para los tenants
 * que tengan token de ubicación disponible.
 *
 * En producción el token de cada ubicación lo custodia el backend de la app
 * Carriersfy Connector Platform y este cliente lo recibe por inyección
 * (ghlAccessTokenFor): el token de HighLevel NUNCA sale hacia el cliente de
 * IA ni se presenta fuera de esta capa. Cada tenant tiene su propia Private
 * Integration y su propio secreto (tenant cero: GHL_TENANT_ZERO_ACCESS_TOKEN;
 * Brazil Signs, primer cliente piloto: GHL_BS_ACCESS_TOKEN — ver config.ts).
 *
 * Reparto de fuentes (DISENO.md D6):
 * - Leads, conversaciones y citas → API de HighLevel EN VIVO.
 * - Estado del empleado, minutos, etapa y checklist → almacén de la casa
 *   (HouseStore; destino: tablas mcp_* de Supabase).
 * - Tenant demo (con fixture de ejemplo) sin token → proveedor de ejemplo,
 *   declarado con dataSource "sample".
 * - Tenant REAL registrado pero aún sin token (piloto pendiente de pegar su
 *   secreto) → listas VACÍAS con la misma etiqueta "sample": jamás recibe el
 *   fixture de otro tenant ni datos inventados de su negocio.
 * - Tenant no registrado → el respaldo lanza error. Jamás se disfraza.
 */

interface GhlClientOpts {
  baseUrl: string;
  accessToken: string;
  locationId: string;
}

class GhlClient {
  constructor(private opts: GhlClientOpts) {}

  private async get(path: string): Promise<Record<string, unknown>> {
    const res = await fetch(`${this.opts.baseUrl}${path}`, {
      headers: {
        Authorization: `Bearer ${this.opts.accessToken}`,
        Version: "2021-07-28",
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      throw new Error(`HighLevel API ${res.status} en ${path.split("?")[0]}`);
    }
    return (await res.json()) as Record<string, unknown>;
  }

  private async post(
    path: string,
    body: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const res = await fetch(`${this.opts.baseUrl}${path}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.opts.accessToken}`,
        Version: "2021-07-28",
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      throw new Error(`HighLevel API ${res.status} en ${path.split("?")[0]}`);
    }
    return (await res.json()) as Record<string, unknown>;
  }

  /**
   * Una página de la búsqueda de contactos. La ruta principal
   * (/contacts/search) pagina con `searchAfter` y devuelve el `total` real
   * del criterio; el respaldo clásico (GET /contacts/?limit=100) no pagina
   * ni da total: se declara con viaSearch=false y total=null, sin inventar.
   */
  async searchContactsPage(opts: {
    limit: number;
    sinceMs: number;
    searchAfter?: [number, string];
  }): Promise<{
    rows: Record<string, unknown>[];
    total: number | null;
    viaSearch: boolean;
  }> {
    try {
      const data = await this.post("/contacts/search", {
        locationId: this.opts.locationId,
        pageLimit: opts.limit,
        sort: [{ field: "dateAdded", direction: "desc" }],
        // Forma verificada contra la API real (2026-12-11): el operador
        // ">=" NO existe en la búsqueda v2 (422) y `gte` no se acepta para
        // dateAdded; el filtro de fecha válido es operator "range" con
        // value {gte, lte} en epoch ms. Con él la API da el `total` real
        // del periodo y pagina con searchAfter sin solape.
        filters: [
          {
            field: "dateAdded",
            operator: "range",
            value: { gte: opts.sinceMs, lte: Date.now() },
          },
        ],
        ...(opts.searchAfter ? { searchAfter: opts.searchAfter } : {}),
      });
      const rows = (data.contacts ?? []) as Record<string, unknown>[];
      return {
        rows,
        total: typeof data.total === "number" ? data.total : null,
        viaSearch: true,
      };
    } catch {
      // Respaldo: listado clásico + filtrado/orden en cliente. Solo sirve
      // la primera ventana (100) y SIN cursor: quien pida página 2 por
      // esta ruta recibe la primera ventana con nextCursor=null declarado.
      const data = await this.get(
        `/contacts/?locationId=${encodeURIComponent(this.opts.locationId)}&limit=100`,
      );
      const rows = ((data.contacts ?? []) as Record<string, unknown>[])
        .filter((c) => toMs(c.dateAdded) >= opts.sinceMs)
        .sort((a, b) => toMs(b.dateAdded) - toMs(a.dateAdded));
      return { rows: rows.slice(0, opts.limit), total: null, viaSearch: false };
    }
  }

  /**
   * Una página de la búsqueda de conversaciones. Pagina con el parámetro
   * `startAfterDate` (epoch ms del lastMessageDate del último registro de
   * la página anterior) — verificado contra la API real el 2026-12-11:
   * `startAfterId` es ignorado por la API (devuelve la página 1 otra vez),
   * `startAfterDate` pagina con 0 solape. El `total` se pasa SOLO si la
   * respuesta lo trae como número; si no viene, total=null (no
   * disponible), jamás una estimación.
   */
  async searchConversationsPage(opts: {
    limit: number;
    startAfterDate?: number;
  }): Promise<{ rows: Record<string, unknown>[]; total: number | null }> {
    const qs = new URLSearchParams({
      locationId: this.opts.locationId,
      limit: String(opts.limit),
      sortBy: "last_message_date",
      sortOrder: "desc",
    });
    if (opts.startAfterDate) qs.set("startAfterDate", String(opts.startAfterDate));
    const data = await this.get(`/conversations/search?${qs.toString()}`);
    return {
      rows: (data.conversations ?? []) as Record<string, unknown>[],
      total: typeof data.total === "number" ? data.total : null,
    };
  }

  async listCalendars(): Promise<Record<string, unknown>[]> {
    const data = await this.get(
      `/calendars/?locationId=${encodeURIComponent(this.opts.locationId)}`,
    );
    return (data.calendars ?? []) as Record<string, unknown>[];
  }

  async listEvents(opts: {
    calendarId: string;
    startMs: number;
    endMs: number;
  }): Promise<Record<string, unknown>[]> {
    // Verificado contra la API real (2026-12-11): /calendars/events exige
    // startTime/endTime en epoch MILISEGUNDOS; con ISO responde 422
    // («startTime must be epoch milliseconds») — con ISO esta tool
    // devolvía error contra la API real desde su primera versión.
    const qs = new URLSearchParams({
      locationId: this.opts.locationId,
      calendarId: opts.calendarId,
      startTime: String(opts.startMs),
      endTime: String(opts.endMs),
    });
    const data = await this.get(`/calendars/events?${qs.toString()}`);
    return (data.events ?? []) as Record<string, unknown>[];
  }

  async getContactName(contactId: string): Promise<string | undefined> {
    try {
      const data = await this.get(`/contacts/${encodeURIComponent(contactId)}`);
      const c = (data.contact ?? data) as Record<string, unknown>;
      return contactDisplayName(c);
    } catch {
      return undefined;
    }
  }
}

function toMs(v: unknown): number {
  if (typeof v === "number") return v;
  if (typeof v === "string") {
    const n = Number(v);
    if (Number.isFinite(n) && v.trim() !== "") return n;
    const t = Date.parse(v);
    return Number.isFinite(t) ? t : 0;
  }
  return 0;
}

function contactDisplayName(c: Record<string, unknown>): string {
  const full = [c.firstName, c.lastName]
    .filter((x): x is string => typeof x === "string" && x.trim() !== "")
    .join(" ")
    .trim();
  if (typeof c.contactName === "string" && c.contactName.trim()) return c.contactName;
  if (full) return full;
  if (typeof c.companyName === "string" && c.companyName.trim()) return c.companyName;
  if (typeof c.name === "string" && c.name.trim()) return c.name;
  return "Sin nombre";
}

const CHANNEL_BY_TYPE: Record<string, string> = {
  TYPE_CALL: "Phone",
  TYPE_SMS: "SMS",
  TYPE_EMAIL: "Email",
  TYPE_WHATSAPP: "WhatsApp",
  TYPE_FACEBOOK: "Facebook",
  TYPE_INSTAGRAM: "Instagram",
  TYPE_WEBCHAT: "Web chat",
  TYPE_GMB: "Google Business",
  TYPE_LIVE_CHAT: "Web chat",
};

function channelLabel(lastMessageType: unknown): string {
  if (typeof lastMessageType !== "string") return "CRM";
  return (
    CHANNEL_BY_TYPE[lastMessageType] ??
    lastMessageType.replace(/^TYPE_/, "").replace(/_/g, " ")
  );
}

export interface HybridProviderOpts {
  tenantLocations: Map<string, string>;
  /** Token de ubicación por tenant (su propio secreto; ver config.ts). */
  ghlAccessTokenFor: (tenantId: string) => string | undefined;
  ghlBaseUrl: string;
  house: HouseStore;
  fallback: SampleDataProvider;
}

const CRM_TOOLS = new Set([
  "list_recent_leads",
  "list_recent_conversations",
  "list_appointments",
]);

export class HybridDataProvider implements DataProvider, SourceAware {
  private clients = new Map<string, GhlClient | null>();

  constructor(private opts: HybridProviderOpts) {}

  private client(tenantId: string): GhlClient | null {
    const cached = this.clients.get(tenantId);
    if (cached !== undefined) return cached;
    const locationId = this.opts.tenantLocations.get(tenantId);
    const token = this.opts.ghlAccessTokenFor(tenantId);
    const client =
      locationId && token
        ? new GhlClient({ baseUrl: this.opts.ghlBaseUrl, accessToken: token, locationId })
        : null;
    this.clients.set(tenantId, client);
    return client;
  }

  dataSourceFor(tenantId: string, tool: string): DataSourceLabel {
    if (!CRM_TOOLS.has(tool)) return "house-store";
    return this.client(tenantId) ? "live" : "sample";
  }

  /**
   * Tenant real REGISTRADO (tiene ubicación) pero todavía sin token y sin
   * fixture de ejemplo: está pendiente de que su secreto se pegue en el
   * Worker. Sus tools del CRM responden SIN datos (listas vacías, fuente
   * declarada "sample" por dataSourceFor) — nunca el fixture de otro tenant
   * y nunca datos inventados de su negocio.
   */
  private pendingWithoutData(tenantId: string): boolean {
    return (
      !this.opts.fallback.hasFixture(tenantId) &&
      this.opts.tenantLocations.has(tenantId)
    );
  }

  // ── Datos de la casa (HouseStore) ────────────────────────────────────────
  async getEmployeeStatus(tenantId: string) {
    return this.opts.house.getEmployeeStatus(tenantId);
  }
  async getMinutesUsage(tenantId: string) {
    return this.opts.house.getMinutesUsage(tenantId);
  }
  async getDeploymentStatus(tenantId: string) {
    return this.opts.house.getDeploymentStatus(tenantId);
  }
  async getActivationChecklist(tenantId: string) {
    return this.opts.house.getActivationChecklist(tenantId);
  }

  // ── CRM en vivo (HighLevel) con respaldo declarado a ejemplo ────────────
  async listRecentLeads(
    tenantId: string,
    opts: { limit: number; days: number; cursor?: string },
  ): Promise<ListPage<Lead>> {
    const client = this.client(tenantId);
    if (!client) {
      if (this.pendingWithoutData(tenantId))
        return { items: [], total: null, nextCursor: null };
      return this.opts.fallback.listRecentLeads(tenantId, opts);
    }
    const searchAfter = opts.cursor
      ? decodeLeadsCursor(opts.cursor)
      : undefined;
    const { rows, total, viaSearch } = await client.searchContactsPage({
      limit: opts.limit,
      sinceMs: Date.now() - opts.days * 86400_000,
      searchAfter,
    });
    const items = rows.slice(0, opts.limit).map((c) => ({
      name: contactDisplayName(c),
      receivedAt: new Date(toMs(c.dateAdded)).toISOString(),
      channel: typeof c.source === "string" && c.source ? c.source : "CRM",
      status: typeof c.type === "string" && c.type ? c.type : "lead",
    }));
    // Cursor siguiente: solo por la ruta que pagina de verdad (search) y
    // solo si la página vino llena y el último registro trae id y fecha —
    // el searchAfter se construye con los valores del sort (dateAdded, id).
    let nextCursor: string | null = null;
    const last = rows[rows.length - 1];
    if (
      viaSearch &&
      rows.length >= opts.limit &&
      last &&
      typeof last.id === "string" &&
      last.id !== ""
    ) {
      nextCursor = encodeLeadsCursor([toMs(last.dateAdded), last.id]);
    }
    return { items, total, nextCursor };
  }

  async listRecentConversations(
    tenantId: string,
    opts: { limit: number; onlyWaiting: boolean; cursor?: string },
  ): Promise<ListPage<ConversationSummary>> {
    const client = this.client(tenantId);
    if (!client) {
      if (this.pendingWithoutData(tenantId))
        return { items: [], total: null, nextCursor: null };
      return this.opts.fallback.listRecentConversations(tenantId, opts);
    }
    const now = Date.now();
    const mapRow = (r: Record<string, unknown>): ConversationSummary => {
      const lastMs = toMs(r.lastMessageDate);
      const direction = r.lastMessageDirection;
      // Quién respondió el último mensaje, con los campos que la API sí da:
      // - entrante sin respuesta posterior → "waiting".
      // - saliente con lastManualMessageDate == lastMessageDate → humano.
      // - saliente sin marca manual → el Empleado Digital (automatización).
      let answeredBy: ConversationSummary["answeredBy"];
      let waitingMinutes: number | null = null;
      if (direction === "inbound") {
        answeredBy = "waiting";
        waitingMinutes = Math.max(0, Math.round((now - lastMs) / 60000));
      } else if (toMs(r.lastManualMessageDate) >= lastMs && lastMs > 0) {
        answeredBy = "human";
      } else {
        answeredBy = "employee";
      }
      const body = typeof r.lastMessageBody === "string" ? r.lastMessageBody : "";
      return {
        contactName:
          (typeof r.contactName === "string" && r.contactName) ||
          (typeof r.fullName === "string" && r.fullName) ||
          "Sin nombre",
        channel: channelLabel(r.lastMessageType),
        lastMessageAt: new Date(lastMs).toISOString(),
        answeredBy,
        waitingMinutes,
        topic: body ? body.slice(0, 90) : "—",
      };
    };

    let startAfterDate = opts.cursor
      ? decodeConvsCursor(opts.cursor)
      : undefined;

    if (!opts.onlyWaiting) {
      const { rows, total } = await client.searchConversationsPage({
        limit: opts.limit,
        startAfterDate,
      });
      const items = rows.slice(0, opts.limit).map(mapRow);
      const last = rows[rows.length - 1];
      const lastMs = last ? toMs(last.lastMessageDate) : 0;
      const nextCursor =
        rows.length >= opts.limit && lastMs > 0
          ? encodeConvsCursor(lastMs)
          : null;
      return { items, total, nextCursor };
    }

    // onlyWaiting: el filtro es de ESTE lado (la API no filtra por "en
    // espera"), así que se recorren páginas del flujo completo hasta
    // llenar el limit o agotar el flujo (tope de seguridad: 5 páginas).
    // El total de la API contaría también las respondidas → total=null,
    // declarado no disponible en vez de un número falso.
    const MAX_PAGES = 5;
    const fetchSize = opts.limit * 2;
    const items: ConversationSummary[] = [];
    let nextCursor: string | null = null;
    for (let page = 0; page < MAX_PAGES; page++) {
      const { rows } = await client.searchConversationsPage({
        limit: fetchSize,
        startAfterDate,
      });
      if (rows.length === 0) {
        nextCursor = null;
        break;
      }
      let lastExaminedMs: number | undefined;
      for (const r of rows) {
        const ms = toMs(r.lastMessageDate);
        if (ms > 0) lastExaminedMs = ms;
        const mapped = mapRow(r);
        if (mapped.answeredBy === "waiting") items.push(mapped);
        if (items.length >= opts.limit) break;
      }
      const exhausted = rows.length < fetchSize;
      if (items.length >= opts.limit) {
        nextCursor = lastExaminedMs ? encodeConvsCursor(lastExaminedMs) : null;
        break;
      }
      if (exhausted) {
        nextCursor = null;
        break;
      }
      // Página llena y aún falta: seguir desde la última examinada. Si es
      // la última vuelta del tope, el cursor queda en la última examinada
      // para que el cliente pueda continuar en otra llamada.
      nextCursor = lastExaminedMs ? encodeConvsCursor(lastExaminedMs) : null;
      startAfterDate = lastExaminedMs;
      if (!startAfterDate) break;
    }
    return { items: items.slice(0, opts.limit), total: null, nextCursor };
  }

  async listAppointments(
    tenantId: string,
    opts: { range: AppointmentRange; limit: number; cursor?: string },
  ): Promise<ListPage<Appointment>> {
    const client = this.client(tenantId);
    if (!client) {
      if (this.pendingWithoutData(tenantId))
        return { items: [], total: null, nextCursor: null };
      return this.opts.fallback.listAppointments(tenantId, opts);
    }
    const now = new Date();
    const startOfToday = new Date(now);
    startOfToday.setHours(0, 0, 0, 0);
    const endOfToday = new Date(now);
    endOfToday.setHours(23, 59, 59, 999);
    const startMs =
      opts.range === "today" ? startOfToday.getTime() : now.getTime();
    const endMs =
      opts.range === "today"
        ? endOfToday.getTime()
        : now.getTime() + (opts.range === "next_7_days" ? 7 : 30) * 86400_000;

    const calendars = (await client.listCalendars()).filter(
      (c) => c.isActive !== false,
    );
    const nameCache = new Map<string, string>();
    const out: Appointment[] = [];
    for (const cal of calendars) {
      const calendarId = String(cal.id ?? "");
      if (!calendarId) continue;
      const service =
        typeof cal.name === "string" && cal.name ? cal.name : "Cita";
      const events = await client.listEvents({ calendarId, startMs, endMs });
      for (const ev of events) {
        const statusRaw = String(ev.appointmentStatus ?? "");
        const status: Appointment["status"] =
          statusRaw === "cancelled" || statusRaw === "invalid"
            ? "cancelled"
            : "confirmed";
        let clientName =
          typeof ev.title === "string" && ev.title.trim() ? ev.title.trim() : "";
        if (clientName.includes("{{")) clientName = "";
        if (!clientName && typeof ev.contactId === "string") {
          const cached = nameCache.get(ev.contactId);
          if (cached) clientName = cached;
          else {
            const name = await client.getContactName(ev.contactId);
            if (name) {
              nameCache.set(ev.contactId, name);
              clientName = name;
            }
          }
        }
        out.push({
          clientName: clientName || "Cita agendada",
          service,
          startsAt: new Date(toMs(ev.startTime) || Date.parse(String(ev.startTime ?? ""))).toISOString(),
          status,
        });
      }
    }
    // La API de calendarios no pagina ni da total: se trae el rango
    // completo (como siempre) y se pagina AQUÍ por desplazamiento. El
    // `total` es por tanto el conteo REAL del rango, no una estimación.
    const all = out.sort((a, b) => a.startsAt.localeCompare(b.startsAt));
    const off = opts.cursor ? decodeOffsetCursor(opts.cursor, "appts") : 0;
    const items = all.slice(off, off + opts.limit);
    const nextOff = off + items.length;
    return {
      items,
      total: all.length,
      nextCursor:
        items.length > 0 && nextOff < all.length
          ? encodeOffsetCursor("appts", nextOff)
          : null,
    };
  }
}
