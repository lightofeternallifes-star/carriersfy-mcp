import type {
  Appointment,
  ChecklistItem,
  ConversationSummary,
  DeploymentStatus,
  EmployeeStatus,
  Lead,
  MinutesUsage,
} from "./provider.js";

/**
 * DATOS DE EJEMPLO — todo lo de este archivo es ficticio y sirve solo para
 * probar el andamiaje en local. Ningún dato es de un cliente real.
 *
 * Hay DOS tenants de ejemplo a propósito: el "tenant cero" (cfsif, la propia
 * ubicación de Carriersfy SI Factory como tenant de prueba) y un segundo
 * tenant (cliente-demo) con datos visiblemente distintos, para poder probar
 * el aislamiento: una llamada con el token de un tenant jamás debe devolver
 * datos del otro (ver el plan de pruebas en DISENO.md §5).
 */

const hoursAgo = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
const daysAgo = (d: number) => new Date(Date.now() - d * 86400_000).toISOString();
const daysFromNow = (d: number, hour = 15) => {
  const t = new Date(Date.now() + d * 86400_000);
  t.setHours(hour, 0, 0, 0);
  return t.toISOString();
};
const todayAt = (hour: number) => {
  const t = new Date();
  t.setHours(hour, 30, 0, 0);
  return t.toISOString();
};

export interface TenantFixture {
  employeeStatus: EmployeeStatus;
  minutesUsage: MinutesUsage;
  leads: Lead[];
  conversations: ConversationSummary[];
  appointments: Appointment[];
  deploymentStatus: DeploymentStatus;
  checklist: ChecklistItem[];
}

const STAGE_NAMES = [
  "Design",
  "Train",
  "Integrate",
  "Test",
  "Certify",
  "Deploy",
  "Monitor",
  "Improve",
];

function stagesUpTo(current: number): DeploymentStatus["stages"] {
  return STAGE_NAMES.map((name, i) => ({
    number: i + 1,
    name,
    state: i + 1 < current ? "done" : i + 1 === current ? "current" : "pending",
  }));
}

export const FIXTURES: Record<string, TenantFixture> = {
  // ── Tenant cero: la propia CFSIF como tenant de prueba ──────────────────
  cfsif: {
    employeeStatus: {
      businessName: "Carriersfy SI Factory",
      employeeName: "Sofify",
      status: "active",
      pauseReason: null,
      channels: {
        voice: "connected",
        whatsapp: "connected",
        sms: "connected",
        email: "connected",
        webchat: "connected",
      },
      lastActivityAt: hoursAgo(1),
      openAlerts: [],
    },
    minutesUsage: {
      planName: "Esencial (ejemplo)",
      cycleStart: daysAgo(14).slice(0, 10),
      cycleEnd: daysFromNow(16).slice(0, 10),
      minutesUsed: 146,
      minutesLimit: 1000,
      percentUsed: 14.6,
      projectedCycleEndMinutes: 313,
      nearLimit: false,
    },
    leads: [
      { name: "Barbería Demo Uno", receivedAt: hoursAgo(3), channel: "Facebook", status: "new" },
      { name: "Taller Demo Dos", receivedAt: hoursAgo(9), channel: "Web chat", status: "contacted" },
      { name: "Clínica Demo Tres", receivedAt: daysAgo(2), channel: "Instagram", status: "qualified" },
      { name: "Sign Shop Demo Cuatro", receivedAt: daysAgo(5), channel: "WhatsApp", status: "new" },
    ],
    conversations: [
      { contactName: "Barbería Demo Uno", channel: "Facebook", lastMessageAt: hoursAgo(3), answeredBy: "employee", waitingMinutes: null, topic: "Precio del Empleado Digital" },
      { contactName: "Taller Demo Dos", channel: "Web chat", lastMessageAt: hoursAgo(9), answeredBy: "human", waitingMinutes: null, topic: "Presupuesto de frenos" },
      { contactName: "Clínica Demo Tres", channel: "Instagram", lastMessageAt: daysAgo(2), answeredBy: "employee", waitingMinutes: null, topic: "Cita de valoración" },
    ],
    appointments: [
      { clientName: "Barbería Demo Uno", service: "Diagnóstico con el Arquitecto", startsAt: todayAt(17), status: "confirmed" },
      { clientName: "Taller Demo Dos", service: "Llamada de seguimiento", startsAt: daysFromNow(1, 11), status: "pending" },
      { clientName: "Clínica Demo Tres", service: "Diagnóstico con el Arquitecto", startsAt: daysFromNow(4, 10), status: "confirmed" },
    ],
    deploymentStatus: {
      currentStage: 7,
      currentStageName: "Monitor",
      stages: stagesUpTo(7),
      nextRequirements: ["Mantener el monitoreo continuo; la etapa Improve se alimenta de los reportes mensuales."],
    },
    checklist: [
      { key: "phone_number", label: "Número de teléfono del empleado", status: "complete", owner: "carriersfy" },
      { key: "channels", label: "Canales conectados (voz, WhatsApp, SMS, email, chat web)", status: "complete", owner: "carriersfy" },
      { key: "calendar", label: "Calendario conectado", status: "complete", owner: "carriersfy" },
      { key: "business_hours", label: "Horario de atención definido", status: "complete", owner: "client" },
      { key: "knowledge_base", label: "Base de conocimiento del negocio", status: "complete", owner: "client" },
    ],
  },

  // ── Segundo tenant de ejemplo: datos distintos a propósito ──────────────
  "cliente-demo": {
    employeeStatus: {
      businessName: "Negocio Demo LLC",
      employeeName: "Valentina",
      status: "active",
      pauseReason: null,
      channels: {
        voice: "connected",
        whatsapp: "disconnected",
        sms: "connected",
        email: "connected",
        webchat: "connected",
      },
      lastActivityAt: hoursAgo(5),
      openAlerts: ["WhatsApp desconectado desde hace 2 días"],
    },
    minutesUsage: {
      planName: "Esencial (ejemplo)",
      cycleStart: daysAgo(21).slice(0, 10),
      cycleEnd: daysFromNow(9).slice(0, 10),
      minutesUsed: 812,
      minutesLimit: 1000,
      percentUsed: 81.2,
      projectedCycleEndMinutes: 1043,
      nearLimit: true,
    },
    leads: [
      { name: "Cliente Demo Alfa", receivedAt: hoursAgo(2), channel: "WhatsApp", status: "new" },
      { name: "Cliente Demo Beta", receivedAt: daysAgo(1), channel: "SMS", status: "contacted" },
    ],
    conversations: [
      { contactName: "Cliente Demo Alfa", channel: "WhatsApp", lastMessageAt: hoursAgo(2), answeredBy: "waiting", waitingMinutes: 47, topic: "¿Cuánto cuesta el servicio?" },
      { contactName: "Cliente Demo Beta", channel: "SMS", lastMessageAt: daysAgo(1), answeredBy: "employee", waitingMinutes: null, topic: "Confirmación de cita" },
    ],
    appointments: [
      { clientName: "Cliente Demo Alfa", service: "Servicio demo", startsAt: daysFromNow(2, 9), status: "confirmed" },
    ],
    deploymentStatus: {
      currentStage: 3,
      currentStageName: "Integrate",
      stages: stagesUpTo(3),
      nextRequirements: [
        "Reconectar el canal de WhatsApp (pendiente del cliente: iniciar sesión de Meta).",
        "Confirmar el calendario del negocio.",
      ],
    },
    checklist: [
      { key: "phone_number", label: "Número de teléfono del empleado", status: "complete", owner: "carriersfy" },
      { key: "channels", label: "Canales conectados (voz, WhatsApp, SMS, email, chat web)", status: "pending", owner: "client" },
      { key: "calendar", label: "Calendario conectado", status: "pending", owner: "client" },
      { key: "business_hours", label: "Horario de atención definido", status: "complete", owner: "client" },
      { key: "knowledge_base", label: "Base de conocimiento del negocio", status: "pending", owner: "carriersfy" },
    ],
  },
};
