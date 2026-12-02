import { FIXTURES, type TenantFixture } from "./fixtures.js";
import type {
  AppointmentRange,
  DataProvider,
} from "./provider.js";

/**
 * Proveedor de datos de EJEMPLO para el andamiaje local.
 * Filtra y acota los fixtures igual que haría el proveedor real, para que
 * las tools se comporten igual hoy con datos ficticios que mañana con datos
 * vivos. Si el tenantId no existe, lanza error: el servidor jamás debe
 * "adivinar" otro tenant como respaldo.
 */
export class SampleDataProvider implements DataProvider {
  private fixture(tenantId: string): TenantFixture {
    const fx = FIXTURES[tenantId];
    if (!fx) throw new Error(`Tenant desconocido: ${tenantId}`);
    return fx;
  }

  async getEmployeeStatus(tenantId: string) {
    return this.fixture(tenantId).employeeStatus;
  }

  async getMinutesUsage(tenantId: string) {
    return this.fixture(tenantId).minutesUsage;
  }

  async listRecentLeads(tenantId: string, opts: { limit: number; days: number }) {
    const since = Date.now() - opts.days * 86400_000;
    return this.fixture(tenantId)
      .leads.filter((l) => new Date(l.receivedAt).getTime() >= since)
      .slice(0, opts.limit);
  }

  async listRecentConversations(
    tenantId: string,
    opts: { limit: number; onlyWaiting: boolean },
  ) {
    let rows = this.fixture(tenantId).conversations;
    if (opts.onlyWaiting) rows = rows.filter((c) => c.answeredBy === "waiting");
    return rows.slice(0, opts.limit);
  }

  async listAppointments(tenantId: string, opts: { range: AppointmentRange }) {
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
    return this.fixture(tenantId)
      .appointments.filter((a) => {
        const t = new Date(a.startsAt).getTime();
        return t >= from && t <= horizon;
      })
      .sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  }

  async getDeploymentStatus(tenantId: string) {
    return this.fixture(tenantId).deploymentStatus;
  }

  async getActivationChecklist(tenantId: string) {
    return this.fixture(tenantId).checklist;
  }
}
