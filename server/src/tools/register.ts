import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { TenantContext } from "../auth.js";
import type {
  DataProvider,
  DataSourceLabel,
  SourceAware,
} from "../data/provider.js";

/**
 * Tools de SOLO LECTURA del MVP (Fase 1).
 *
 * Invariantes que este archivo garantiza:
 *  - Ninguna tool acepta tenantId/locationId ni nada parecido: el tenant
 *    viene cerrado (closure) desde el token.
 *  - Ninguna tool escribe, cobra ni borra: solo consulta el DataProvider.
 *  - ENFORCEMENT DE SCOPES: una tool solo se registra en la instancia del
 *    servidor si el token trae su scope (Grupo A → operation:read, Grupo C
 *    → factory:read). Sin el scope, la tool ni siquiera EXISTE para ese
 *    token: no aparece en tools/list y llamarla devuelve error.
 *  - Toda respuesta lleva una envoltura con el tenant resuelto y la fuente
 *    de datos REAL de esa llamada (live / house-store / sample).
 *  - Toda llamada queda auditada (stdout + archivo JSONL si está
 *    configurado; destino de producción: tabla mcp_audit_log).
 */

export const TOOL_SCOPES: Record<string, string> = {
  get_employee_status: "operation:read",
  get_minutes_usage: "operation:read",
  list_recent_leads: "operation:read",
  list_recent_conversations: "operation:read",
  list_appointments: "operation:read",
  get_deployment_status: "factory:read",
  get_activation_checklist: "factory:read",
};

interface Envelope {
  tenant: string;
  role: string;
  dataSource: DataSourceLabel;
  tool: string;
  data: unknown;
  /**
   * Metadatos de paginación (Fase 1.1) — SOLO en las tools de lista.
   * Campo HERMANO de `data`: los clientes históricos que leen `data`
   * como arreglo no se rompen. `total: null` = la fuente no lo dio en
   * esta ruta (no disponible), jamás una estimación.
   */
  page?: {
    returned: number;
    total: number | null;
    nextCursor: string | null;
    hasMore: boolean;
  };
}

export interface RegisterOpts {
  /**
   * Sumidero opcional de auditoría además de stdout. La plataforma decide:
   * Node inyecta el append al JSONL local (ver src/index.ts); Workers no
   * inyecta nada (no hay sistema de archivos: queda stdout/logs, y el
   * destino de producción es la tabla mcp_audit_log vía binding).
   */
  auditSink?: (line: string) => void;
}

function makeAudit(opts: RegisterOpts) {
  return (ctx: TenantContext, tool: string, result: "ok" | "error") => {
    const line = JSON.stringify({
      audit: true,
      at: new Date().toISOString(),
      tenant: ctx.tenantId,
      identity: ctx.identityId,
      role: ctx.role,
      via: ctx.via,
      tool,
      result,
    });
    console.log(line);
    if (opts.auditSink) {
      try {
        opts.auditSink(line);
      } catch {
        // La auditoría persistente nunca debe tumbar una llamada.
      }
    }
  };
}

export function registerReadOnlyTools(
  server: McpServer,
  ctx: TenantContext,
  provider: DataProvider,
  opts: RegisterOpts = {},
): void {
  const t = ctx.tenantId; // ← el tenant sale del token, jamás de los args
  const audit = makeAudit(opts);
  const sourceOf = (tool: string): DataSourceLabel =>
    (provider as Partial<SourceAware>).dataSourceFor?.(t, tool) ?? "sample";
  const allowed = (tool: string): boolean =>
    ctx.scopes.includes(TOOL_SCOPES[tool]);

  function ok(tool: string, data: unknown) {
    audit(ctx, tool, "ok");
    const envelope: Envelope = {
      tenant: ctx.tenantId,
      role: ctx.role,
      dataSource: sourceOf(tool),
      tool,
      data,
    };
    return {
      content: [
        { type: "text" as const, text: JSON.stringify(envelope, null, 2) },
      ],
      structuredContent: envelope as unknown as Record<string, unknown>,
    };
  }

  /** Respuesta de una tool de LISTA: `data` sigue siendo el arreglo de
   *  siempre y la paginación viaja en el campo hermano `page`. */
  function okList(
    tool: string,
    page: { items: unknown[]; total: number | null; nextCursor: string | null },
  ) {
    const res = ok(tool, page.items);
    const meta = {
      returned: page.items.length,
      total: page.total,
      nextCursor: page.nextCursor,
      hasMore: page.nextCursor !== null,
    };
    const envelope = res.structuredContent as unknown as Envelope;
    envelope.page = meta;
    res.content[0].text = JSON.stringify(envelope, null, 2);
    return res;
  }

  function fail(tool: string, err: unknown) {
    audit(ctx, tool, "error");
    const message = err instanceof Error ? err.message : String(err);
    // La respuesta de error TAMBIÉN declara tenant y fuente (sin datos):
    // un tenant registrado cuyo dato aún no existe responde así, jamás con
    // datos de otro tenant ni inventados.
    const envelope = {
      tenant: ctx.tenantId,
      dataSource: sourceOf(tool),
      tool,
      error: message,
    };
    return {
      isError: true,
      content: [{ type: "text" as const, text: JSON.stringify(envelope) }],
    };
  }

  if (allowed("get_employee_status")) {
    server.registerTool(
      "get_employee_status",
      {
        title: "Digital Employee Status",
        annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
        description:
          "Returns the current status of the authenticated business's Digital Employee: whether it is active or paused (and why), which channels are connected (voice, WhatsApp, SMS, email, web chat), its last activity time, and any open alerts. The business is determined by the access token; this tool cannot query any other business.",
        inputSchema: {},
      },
      async () => {
        try {
          return ok("get_employee_status", await provider.getEmployeeStatus(t));
        } catch (e) {
          return fail("get_employee_status", e);
        }
      },
    );
  }

  if (allowed("get_minutes_usage")) {
    server.registerTool(
      "get_minutes_usage",
      {
        title: "Voice Minutes Usage",
        annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
        description:
          "Returns the authenticated business's Digital Employee voice-minutes usage for the current billing cycle: plan name, cycle dates, minutes used, plan limit, percentage used, projected end-of-cycle minutes, and whether usage is close to the plan limit (nearLimit). The business is determined by the access token.",
        inputSchema: {},
      },
      async () => {
        try {
          return ok("get_minutes_usage", await provider.getMinutesUsage(t));
        } catch (e) {
          return fail("get_minutes_usage", e);
        }
      },
    );
  }

  if (allowed("list_recent_leads")) {
    server.registerTool(
      "list_recent_leads",
      {
        title: "Recent Leads",
        annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
        description:
          "Lists the most recent leads captured for the authenticated business by its Digital Employee: name, date received, channel, and status. This is the new-customer evidence the employee generates. Optional parameters: limit (1-50, default 10), days (1-90, default 30), and cursor (opaque string from a previous response's page.nextCursor, to fetch the next page). The response's page field reports how many were returned, the total number of leads in the period (page.total, when the source provides it), and page.nextCursor for the following page (null when there are no more). The business is determined by the access token.",
        inputSchema: {
          limit: z.number().int().min(1).max(50).default(10),
          days: z.number().int().min(1).max(90).default(30),
          cursor: z.string().min(1).max(512).optional(),
        },
      },
      async ({ limit, days, cursor }) => {
        try {
          return okList(
            "list_recent_leads",
            await provider.listRecentLeads(t, { limit, days, cursor }),
          );
        } catch (e) {
          return fail("list_recent_leads", e);
        }
      },
    );
  }

  if (allowed("list_recent_conversations")) {
    server.registerTool(
      "list_recent_conversations",
      {
        title: "Recent Conversations",
        annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
        description:
          "Lists recent conversations of the authenticated business with a short summary for each: contact name, channel, last message time, who answered (employee, human, or waiting), waiting time when applicable, and topic. Optional parameters: limit (1-50, default 10), onlyWaiting (boolean, default false) to list only conversations still waiting for a reply, and cursor (opaque string from a previous response's page.nextCursor, to fetch the next page). The response's page field reports how many were returned, page.total when the source provides a total (without onlyWaiting; with onlyWaiting the total is not available and page.total is null), and page.nextCursor for the following page (null when there are no more). The business is determined by the access token.",
        inputSchema: {
          limit: z.number().int().min(1).max(50).default(10),
          onlyWaiting: z.boolean().default(false),
          cursor: z.string().min(1).max(512).optional(),
        },
      },
      async ({ limit, onlyWaiting, cursor }) => {
        try {
          return okList(
            "list_recent_conversations",
            await provider.listRecentConversations(t, { limit, onlyWaiting, cursor }),
          );
        } catch (e) {
          return fail("list_recent_conversations", e);
        }
      },
    );
  }

  if (allowed("list_appointments")) {
    server.registerTool(
      "list_appointments",
      {
        title: "Appointments",
        annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
        description:
          "Lists appointments of the authenticated business for a time range: 'today', 'next_7_days' (default), or 'next_30_days'. Each appointment includes client name, service, start time, and status. Optional parameters: limit (1-200, default 100) and cursor (opaque string from a previous response's page.nextCursor, to fetch the next page). The response's page field reports how many were returned, page.total with the full number of appointments in the range, and page.nextCursor for the following page (null when there are no more). The business is determined by the access token.",
        inputSchema: {
          range: z
            .enum(["today", "next_7_days", "next_30_days"])
            .default("next_7_days"),
          limit: z.number().int().min(1).max(200).default(100),
          cursor: z.string().min(1).max(512).optional(),
        },
      },
      async ({ range, limit, cursor }) => {
        try {
          return okList(
            "list_appointments",
            await provider.listAppointments(t, { range, limit, cursor }),
          );
        } catch (e) {
          return fail("list_appointments", e);
        }
      },
    );
  }

  if (allowed("get_deployment_status")) {
    server.registerTool(
      "get_deployment_status",
      {
        title: "Deployment Status",
        annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
        description:
          "Returns which of Carriersfy's 8 factory stages (1 Design, 2 Train, 3 Integrate, 4 Test, 5 Certify, 6 Deploy, 7 Monitor, 8 Improve) the authenticated business's Digital Employee is currently in, the state of every stage, and what is still required to advance. The business is determined by the access token.",
        inputSchema: {},
      },
      async () => {
        try {
          return ok(
            "get_deployment_status",
            await provider.getDeploymentStatus(t),
          );
        } catch (e) {
          return fail("get_deployment_status", e);
        }
      },
    );
  }

  if (allowed("get_activation_checklist")) {
    server.registerTool(
      "get_activation_checklist",
      {
        title: "Activation Checklist",
        annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
        description:
          "Returns the activation checklist of the authenticated business: each setup item (phone number, connected channels, calendar, business hours, knowledge base), whether it is complete or pending, and who owns each pending item (the client or Carriersfy). The business is determined by the access token.",
        inputSchema: {},
      },
      async () => {
        try {
          return ok(
            "get_activation_checklist",
            await provider.getActivationChecklist(t),
          );
        } catch (e) {
          return fail("get_activation_checklist", e);
        }
      },
    );
  }
}
