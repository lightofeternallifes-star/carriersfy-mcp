import { FIXTURES } from "./fixtures.js";
import type {
  ChecklistItem,
  DeploymentStatus,
  EmployeeStatus,
  MinutesUsage,
} from "./provider.js";

/**
 * Almacén de los datos PROPIOS DE LA CASA (lo que HighLevel no sabe):
 * estado del empleado, medidor de minutos, etapa de la fábrica y checklist.
 *
 * La interfaz es el contrato. La implementación de esta fase es en memoria,
 * sembrada con el estado conocido de los tenants de prueba — es el sustituto
 * local de las tablas `mcp_*` de db/schema.sql. El destino de producción es
 * Supabase (proyecto de la casa aún por asignar — ver FASE-1.md): al
 * conectarlo, esta clase se sustituye sin tocar las tools.
 *
 * Regla: un tenant desconocido es un ERROR, nunca un respaldo a otro tenant.
 */
export interface HouseStore {
  getEmployeeStatus(tenantId: string): Promise<EmployeeStatus>;
  getMinutesUsage(tenantId: string): Promise<MinutesUsage>;
  getDeploymentStatus(tenantId: string): Promise<DeploymentStatus>;
  getActivationChecklist(tenantId: string): Promise<ChecklistItem[]>;
}

export class InMemoryHouseStore implements HouseStore {
  private tenant(tenantId: string) {
    const fx = FIXTURES[tenantId];
    if (!fx) throw new Error(`Tenant desconocido en el almacén de la casa: ${tenantId}`);
    return fx;
  }
  async getEmployeeStatus(tenantId: string) {
    return this.tenant(tenantId).employeeStatus;
  }
  async getMinutesUsage(tenantId: string) {
    return this.tenant(tenantId).minutesUsage;
  }
  async getDeploymentStatus(tenantId: string) {
    return this.tenant(tenantId).deploymentStatus;
  }
  async getActivationChecklist(tenantId: string) {
    return this.tenant(tenantId).checklist;
  }
}
