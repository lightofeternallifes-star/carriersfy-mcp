import type { HouseStore } from "./house-store.js";
import type {
  Appointment,
  AppointmentRange,
  ConversationSummary,
  DataProvider,
  DataSourceLabel,
  Lead,
  SourceAware,
} from "./provider.js";

/**
 * Proveedor de datos REAL contra la API de HighLevel (v2), para los tenants
 * que tengan token de ubicación disponible.
 *
 * En producción el token de cada ubicación lo custodia el backend de la app
 * Carriersfy Connector Platform y este cliente lo recibe por inyección
 * (ghlAccessTokenFor): el token de HighLevel NUNCA sale hacia el cliente de
 * IA ni se presenta fuera de esta capa. En esta fase solo el tenant cero
 * (la ubicación de la propia CFSIF) puede tener token, vía la variable de
 * entorno GHL_TENANT_ZERO_ACCESS_TOKEN.
 *
 * Reparto de fuentes (DISENO.md D6):
 * - Leads, conversaciones y citas → API de HighLevel EN VIVO.
 * - Estado del empleado, minutos, etapa y checklist → almacén de la casa
 *   (HouseStore; destino: tablas mcp_* de Supabase).
 * - Tenant sin token de ubicación → cae al proveedor de ejemplo, y la
 *   envoltura lo declara con dataSource "sample". Jamás se disfraza.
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

  async searchContacts(opts: {
    limit: number;
    sinceMs: number;
  }): Promise<Record<string, unknown>[]> {
    try {
      const data = await this.post("/contacts/search", {
        locationId: this.opts.locationId,
        pageLimit: opts.limit,
        sort: [{ field: "dateAdded", direction: "desc" }],
        filters: [
          {
            field: "dateAdded",
            operator: ">=",
            value: new Date(opts.sinceMs).toISOString(),
          },
        ],
      });
      const rows = (data.contacts ?? []) as Record<string, unknown>[];
      return rows;
    } catch {
      // Respaldo: listado clásico + filtrado/orden en cliente.
      const data = await this.get(
        `/contacts/?locationId=${encodeURIComponent(this.opts.locationId)}&limit=100`,
      );
      const rows = ((data.contacts ?? []) as Record<string, unknown>[])
        .filter((c) => toMs(c.dateAdded) >= opts.sinceMs)
        .sort((a, b) => toMs(b.dateAdded) - toMs(a.dateAdded));
      return rows.slice(0, opts.limit);
    }
  }

  async searchConversations(opts: {
    limit: number;
  }): Promise<Record<string, unknown>[]> {
    const data = await this.get(
      `/conversations/search?locationId=${encodeURIComponent(this.opts.locationId)}&limit=${opts.limit}&sortBy=last_message_date&sortOrder=desc`,
    );
    return (data.conversations ?? []) as Record<string, unknown>[];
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
    const qs = new URLSearchParams({
      locationId: this.opts.locationId,
      calendarId: opts.calendarId,
      startTime: new Date(opts.startMs).toISOString(),
      endTime: new Date(opts.endMs).toISOString(),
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
  /** Token de ubicación por tenant (solo tenant cero en esta fase). */
  ghlAccessTokenFor: (tenantId: string) => string | undefined;
  ghlBaseUrl: string;
  house: HouseStore;
  fallback: DataProvider;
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
    opts: { limit: number; days: number },
  ): Promise<Lead[]> {
    const client = this.client(tenantId);
    if (!client) return this.opts.fallback.listRecentLeads(tenantId, opts);
    const rows = await client.searchContacts({
      limit: opts.limit,
      sinceMs: Date.now() - opts.days * 86400_000,
    });
    return rows.slice(0, opts.limit).map((c) => ({
      name: contactDisplayName(c),
      receivedAt: new Date(toMs(c.dateAdded)).toISOString(),
      channel: typeof c.source === "string" && c.source ? c.source : "CRM",
      status: typeof c.type === "string" && c.type ? c.type : "lead",
    }));
  }

  async listRecentConversations(
    tenantId: string,
    opts: { limit: number; onlyWaiting: boolean },
  ): Promise<ConversationSummary[]> {
    const client = this.client(tenantId);
    if (!client)
      return this.opts.fallback.listRecentConversations(tenantId, opts);
    const rows = await client.searchConversations({ limit: opts.limit * 2 });
    const now = Date.now();
    let out: ConversationSummary[] = rows.map((r) => {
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
    });
    if (opts.onlyWaiting) out = out.filter((c) => c.answeredBy === "waiting");
    return out.slice(0, opts.limit);
  }

  async listAppointments(
    tenantId: string,
    opts: { range: AppointmentRange },
  ): Promise<Appointment[]> {
    const client = this.client(tenantId);
    if (!client) return this.opts.fallback.listAppointments(tenantId, opts);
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
    return out.sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  }
}
