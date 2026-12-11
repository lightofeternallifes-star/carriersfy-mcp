/**
 * Cursores de paginación de las tools de lista (Fase 1.1 — DISENO.md §10).
 *
 * Un cursor es una cadena OPACA para el cliente: base64url de un JSON con
 * versión y la tool dueña. Cada proveedor lo interpreta a su manera:
 *  - leads (HighLevel): `sa` = searchAfter de la búsqueda de contactos
 *    (valores del ÚLTIMO registro de la página anterior, en el orden del
 *    sort: [dateAddedMs, id]).
 *  - conversaciones (HighLevel): `afterDate` = lastMessageDate (epoch ms)
 *    de la última conversación examinada (parámetro startAfterDate de
 *    /conversations/search — verificado contra la API real el 2026-12-11:
 *    el parámetro startAfterId existe en la documentación pero la API lo
 *    IGNORA y devuelve siempre la primera página; startAfterDate sí
 *    pagina, con 0 solape).
 *  - citas y proveedor de ejemplo: `off` = desplazamiento sobre la lista
 *    completa ya ordenada (la API de calendarios no pagina: se trae el
 *    rango entero y se corta aquí, por eso su `total` es el conteo real).
 *
 * Un cursor de otra tool, corrupto o de otra versión se RECHAZA con error
 * claro: jamás se "interpreta" en silencio ni se cae a la primera página.
 */

export type CursorTool = "leads" | "convs" | "appts";

interface CursorPayload {
  v: 1;
  tool: CursorTool;
  sa?: [number, string];
  afterDate?: number;
  off?: number;
}

function encode(payload: CursorPayload): string {
  const json = JSON.stringify(payload);
  const bytes = new TextEncoder().encode(json);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function decode(raw: string): CursorPayload {
  let parsed: unknown;
  try {
    const b64 = raw.replace(/-/g, "+").replace(/_/g, "/");
    const bin = atob(b64);
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    parsed = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new Error("Cursor de paginación inválido: no se pudo decodificar.");
  }
  const p = parsed as Partial<CursorPayload> | null;
  if (!p || typeof p !== "object" || p.v !== 1 || typeof p.tool !== "string") {
    throw new Error("Cursor de paginación inválido: formato no reconocido.");
  }
  return p as CursorPayload;
}

function expectTool(p: CursorPayload, tool: CursorTool): void {
  if (p.tool !== tool) {
    throw new Error(
      "Cursor de paginación inválido: pertenece a otra lista. Pide la primera página sin cursor.",
    );
  }
}

// ── Leads: searchAfter de HighLevel ──────────────────────────────────────
export function encodeLeadsCursor(searchAfter: [number, string]): string {
  return encode({ v: 1, tool: "leads", sa: searchAfter });
}

export function decodeLeadsCursor(raw: string): [number, string] {
  const p = decode(raw);
  expectTool(p, "leads");
  if (
    !Array.isArray(p.sa) ||
    typeof p.sa[0] !== "number" ||
    typeof p.sa[1] !== "string"
  ) {
    throw new Error("Cursor de paginación inválido para leads.");
  }
  return p.sa;
}

// ── Conversaciones: startAfterDate de HighLevel ──────────────────────────
export function encodeConvsCursor(afterDateMs: number): string {
  return encode({ v: 1, tool: "convs", afterDate: afterDateMs });
}

export function decodeConvsCursor(raw: string): number {
  const p = decode(raw);
  expectTool(p, "convs");
  if (typeof p.afterDate !== "number" || !(p.afterDate > 0)) {
    throw new Error("Cursor de paginación inválido para conversaciones.");
  }
  return p.afterDate;
}

// ── Desplazamiento (citas en vivo y proveedor de ejemplo) ────────────────
export function encodeOffsetCursor(tool: CursorTool, off: number): string {
  return encode({ v: 1, tool, off });
}

export function decodeOffsetCursor(raw: string, tool: CursorTool): number {
  const p = decode(raw);
  expectTool(p, tool);
  if (typeof p.off !== "number" || !Number.isInteger(p.off) || p.off < 0) {
    throw new Error("Cursor de paginación inválido: desplazamiento corrupto.");
  }
  return p.off;
}
