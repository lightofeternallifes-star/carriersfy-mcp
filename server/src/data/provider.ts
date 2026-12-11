/**
 * Capa de datos del MCP de Carriersfy.
 *
 * Las tools NUNCA leen fuentes directamente: piden datos a un DataProvider
 * pasando el tenantId que el servidor derivó del token. Hoy el proveedor es
 * de datos de ejemplo (SampleDataProvider). En la Fase 1 completa lo
 * sustituye un proveedor real que combina:
 *  - el backend de la app Carriersfy Connector Platform (API de HighLevel
 *    con el token de LA ubicación del tenant), y
 *  - la base propia de la casa en Supabase (minutos, etapa de fábrica,
 *    checklist) — ver db/schema.sql.
 */

export interface EmployeeStatus {
  businessName: string;
  employeeName: string;
  status: "active" | "paused";
  pauseReason: string | null;
  channels: {
    voice: "connected" | "disconnected";
    whatsapp: "connected" | "disconnected";
    sms: "connected" | "disconnected";
    email: "connected" | "disconnected";
    webchat: "connected" | "disconnected";
  };
  lastActivityAt: string; // ISO 8601
  openAlerts: string[];
}

export interface MinutesUsage {
  planName: string;
  cycleStart: string; // ISO date
  cycleEnd: string; // ISO date
  minutesUsed: number;
  minutesLimit: number;
  percentUsed: number;
  projectedCycleEndMinutes: number;
  nearLimit: boolean;
}

export interface Lead {
  name: string;
  receivedAt: string; // ISO 8601
  channel: string;
  status: string;
}

export interface ConversationSummary {
  contactName: string;
  channel: string;
  lastMessageAt: string; // ISO 8601
  answeredBy: "employee" | "human" | "waiting";
  waitingMinutes: number | null;
  topic: string;
}

export interface Appointment {
  clientName: string;
  service: string;
  startsAt: string; // ISO 8601
  status: "confirmed" | "pending" | "cancelled";
}

export interface FactoryStage {
  number: number;
  name: string;
  state: "done" | "current" | "pending";
}

export interface DeploymentStatus {
  currentStage: number;
  currentStageName: string;
  stages: FactoryStage[];
  nextRequirements: string[];
}

export interface ChecklistItem {
  key: string;
  label: string;
  status: "complete" | "pending";
  owner: "client" | "carriersfy";
}

export type AppointmentRange = "today" | "next_7_days" | "next_30_days";

/**
 * Etiqueta honesta de la fuente de cada respuesta (va en la envoltura):
 * - "live": leído en vivo de la API de HighLevel en esta llamada.
 * - "house-store": dato propio de la casa servido por su almacén (hoy local,
 *   destino: tablas mcp_* de Supabase — ver db/schema.sql).
 * - "sample": dato de EJEMPLO del andamiaje. Nunca se disfraza de real.
 */
export type DataSourceLabel = "sample" | "live" | "house-store";

export interface SourceAware {
  dataSourceFor(tenantId: string, tool: string): DataSourceLabel;
}

/**
 * Una página de resultados de una tool de lista (Fase 1.1 — DISENO.md §10).
 *
 * - `items`: los registros de ESTA página (la tool los expone en `data`,
 *   igual que siempre: la forma histórica no cambia).
 * - `total`: total REAL de registros que cumplen el criterio, SOLO cuando
 *   la fuente lo da o lo conoce con certeza:
 *   - contactos de HighLevel: el `total` que devuelve /contacts/search.
 *   - conversaciones: el `total` de /conversations/search SI la respuesta
 *     lo trae (sin filtro onlyWaiting; con el filtro es null, porque la
 *     API contaría también las ya respondidas y sería un número falso).
 *   - citas: conteo del conjunto completo del rango (la API de
 *     calendarios no pagina: se trae todo y el conteo es real).
 *   - `null` = la fuente no lo dio en esta ruta. NUNCA se estima ni se
 *     inventa: null significa "no disponible", no cero.
 * - `nextCursor`: cursor opaco para la página siguiente, o null cuando no
 *   hay (o no puede haber) más páginas por esta ruta.
 */
export interface ListPage<T> {
  items: T[];
  total: number | null;
  nextCursor: string | null;
}

export interface DataProvider {
  getEmployeeStatus(tenantId: string): Promise<EmployeeStatus>;
  getMinutesUsage(tenantId: string): Promise<MinutesUsage>;
  listRecentLeads(
    tenantId: string,
    opts: { limit: number; days: number; cursor?: string },
  ): Promise<ListPage<Lead>>;
  listRecentConversations(
    tenantId: string,
    opts: { limit: number; onlyWaiting: boolean; cursor?: string },
  ): Promise<ListPage<ConversationSummary>>;
  listAppointments(
    tenantId: string,
    opts: { range: AppointmentRange; limit: number; cursor?: string },
  ): Promise<ListPage<Appointment>>;
  getDeploymentStatus(tenantId: string): Promise<DeploymentStatus>;
  getActivationChecklist(tenantId: string): Promise<ChecklistItem[]>;
}
