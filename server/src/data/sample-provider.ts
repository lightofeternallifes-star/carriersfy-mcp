import { FIXTURES, type TenantFixture } from "./fixtures.js";
import {
  decodeOffsetCursor,
  encodeOffsetCursor,
  type CursorTool,
} from "./pagination.js";
import type {
  AppointmentRange,
  DataProvider,
  ListPage,
} from "./provider.js";

/**
 * Proveedor de datos de EJEMPLO para el andamiaje local.
 * Filtra y acota los fixtures igual que haría el proveedor real, para que
 * las tools se comporten igual hoy con datos ficticios que mañana con datos
 * vivos. Si el tenantId no existe, lanza error: el servidor jamás debe
 * "adivinar" otro tenant como respaldo.
 *
 * Paginación (Fase 1.1): el conjunto filtrado vive completo en memoria, así
 * que el cursor es un desplazamiento y el `total` es el conteo REAL del
 * conjunto filtrado — la misma semántica que declara provider.ts.
 */
export class SampleDataProvider implements DataProvider {
  /** ¿Existe un fixture de ejemplo para este tenant? (solo tenants demo). */
  hasFixture(tenantId: string): boolean {
    return Object.prototype.hasOwnProperty.call(FIXTURES, tenantId);
  }

  private fixture(tenantId: string): TenantFixture {
    const fx = FIXTURES[tenantId];
    if (!fx) throw new Error(`Tenant desconocido: ${tenantId}`);
    return fx;
  }

  private page<T>(
    all: T[],
    tool: CursorTool,
    limit: number,
    cursor?: string,
  ): ListPage<T> {
    const off = cursor ? decodeOffsetCursor(cursor, tool) : 0;
    const items = all.slice(off, off + limit);
    const nextOff = off + items.length;
    return {
      items,
      total: all.length,
      nextCursor:
        items.length > 0 && nextOff < all.length
          ? encodeOffsetCursor(tool, nextOff)
          : null,
    };
  }

  async getEmployeeStatus(tenantId: string) {
    return this.fixture(tenantId).employeeStatus;
  }

  async getMinutesUsage(tenantId: string) {
    return this.fixture(tenantId).minutesUsage;
  }

  async listRecentLeads(
    tenantId: string,
    opts: { limit: number; days: number; cursor?: string },
  ) {
    const since = Date.now() - opts.days * 86400_000;
    const all = this.fixture(tenantId).leads.filter(
      (l) => new Date(l.receivedAt).getTime() >= since,
    );
    return this.page(all, "leads", opts.limit, opts.cursor);
  }

  async listRecentConversations(
    tenantId: string,
    opts: { limit: number; onlyWaiting: boolean; cursor?: string },
  ) {
    let rows = this.fixture(tenantId).conversations;
    if (opts.onlyWaiting) rows = rows.filter((c) => c.answeredBy === "waiting");
    return this.page(rows, "convs", opts.limit, opts.cursor);
  }

  async listAppointments(
    tenantId: string,
    opts: { range: AppointmentRange; limit: number; cursor?: string },
  ) {
    const now = new Date();
    const startOfToday = new Date(now);
    startOfToday.setHours(0, 0, 0, 0);
    const endOfToday = new Date(now);
    endOfToday.setHours(23, 59, 59, 999);
    const horizon =
      opts.range === "today"
        ? endOfToday.getTime()
        : now.getTime() + (opts.range === "next_7_days" ? 7 : 30) * 86400_000;
    const from = opts.range === "today" ? startOfToday.getTime() : now.getTime() - 1;
    const all = this.fixture(tenantId)
      .appointments.filter((a) => {
        const t = new Date(a.startsAt).getTime();
        return t >= from && t <= horizon;
      })
      .sort((a, b) => a.startsAt.localeCompare(b.startsAt));
    return this.page(all, "appts", opts.limit, opts.cursor);
  }

  async getDeploymentStatus(tenantId: string) {
    return this.fixture(tenantId).deploymentStatus;
  }

  async getActivationChecklist(tenantId: string) {
    return this.fixture(tenantId).checklist;
  }
}
