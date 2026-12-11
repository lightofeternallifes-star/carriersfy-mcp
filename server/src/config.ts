/**
 * Configuración del servidor. TODO se lee de variables de entorno.
 * Nunca hay credenciales reales en el código ni en archivos del repo:
 * los .env reales viven solo en la máquina/hosting y están en .gitignore.
 */

// Node 24 trae loadEnvFile de serie: carga .env local si existe (desarrollo).
try {
  process.loadEnvFile();
} catch {
  // Sin .env local: se usan las variables del entorno del proceso.
}

export interface OAuthLocationBinding {
  locationId: string;
  tenantId: string;
  businessName: string;
}

export interface OAuthIdentity {
  identityId: string;
  displayName: string;
  role: "owner" | "team" | "carriersfy_ops";
  locations: OAuthLocationBinding[];
}

export interface DevUser {
  username: string;
  password: string;
  identityId: string;
}

export interface AppConfig {
  port: number;
  /** URL pública del servidor (issuer OAuth). En producción: https://mcp.carriersfy.ai */
  publicBaseUrl: string;
  /** Audiencia esperada en los access tokens (el recurso MCP). */
  resourceUrl: string;
  /** Vida del access token en segundos (diseño: ≤ 3600). */
  accessTokenTtlSeconds: number;
  /** Claves de firma RS256 como JWK (JSON). Si faltan, se genera un par efímero (solo dev). */
  signingJwkPrivate?: Record<string, unknown>;
  signingJwkPublic?: Record<string, unknown>;
  /** Identidades conocidas por el servidor de autorización (sustituto local de mcp_identities). */
  identities: Map<string, OAuthIdentity>;
  /**
   * Usuarios del login LOCAL del consentimiento. En producción este paso lo
   * aporta la sesión de la app Carriersfy Connector Platform (la sesión de
   * HighLevel del usuario): el resto del flujo (consentimiento → código →
   * token con claims) es idéntico. Ver DISENO.md §3.1 paso 3.
   */
  devUsers: Map<string, DevUser>;
  /**
   * Mapa de tokens de DESARROLLO heredado del andamiaje (token -> tenantId).
   * Solo se consulta si MCP_DEV_TOKENS está definido; en producción no se
   * define y la única vía es el JWT OAuth 2.1. Se conserva para poder correr
   * la prueba de humo original del andamiaje en local.
   */
  devTokens: Map<string, string>;
  /** Ruta del log de auditoría JSONL (además de stdout). Vacío = solo stdout. */
  auditLogFile?: string;
  /**
   * Token de administración del registro de clientes OAuth (secreto del
   * Worker OAUTH_REGISTRATION_ADMIN_TOKEN). El registro dinámico público
   * (DCR) está CERRADO (decisión de Juan, 2026-12-08, tras la auditoría
   * OAuth/DCR): sin este token el endpoint /oauth/register responde 404,
   * y con él solo acepta peticiones que lo presenten como Bearer. Los
   * clientes los crea la casa y se entregan al cliente (modelo Brazil
   * Signs); nadie se autorregistra.
   */
  registrationAdminToken?: string;
  /** Ubicaciones de HighLevel por tenant: tenantId -> ghl_location_id. */
  tenantLocations: Map<string, string>;
  /**
   * Access tokens de la API de HighLevel POR TENANT (cada ubicación tiene
   * su propia Private Integration y su propio secreto en el Worker):
   * tenantId -> token. Un tenant registrado sin token queda "pendiente":
   * sus tools del CRM responden sin datos y con la fuente declarada.
   */
  ghlAccessTokens: Map<string, string>;
  /**
   * Access token del tenant cero (lo custodia en producción el backend de
   * la Connector Platform). Alias de ghlAccessTokens.get("cfsif"), que se
   * conserva para /health y los registros de arranque.
   */
  ghlTenantZeroAccessToken?: string;
  ghlApiBaseUrl: string;
}

function parseJsonEnv<T>(name: string, raw: string | undefined): T | undefined {
  if (!raw) return undefined;
  try {
    return JSON.parse(raw) as T;
  } catch {
    throw new Error(`${name} no es JSON válido.`);
  }
}

function parseDevTokens(raw: string | undefined): Map<string, string> {
  const map = new Map<string, string>();
  const parsed = parseJsonEnv<Record<string, string>>("MCP_DEV_TOKENS", raw);
  if (!parsed) return map;
  for (const [token, tenantId] of Object.entries(parsed)) {
    if (token && tenantId) map.set(token, tenantId);
  }
  return map;
}

function parseIdentities(
  raw: string | undefined,
): Map<string, OAuthIdentity> {
  const map = new Map<string, OAuthIdentity>();
  const parsed = parseJsonEnv<Record<string, Omit<OAuthIdentity, "identityId">>>(
    "OAUTH_IDENTITIES",
    raw,
  );
  if (!parsed) return map;
  for (const [identityId, v] of Object.entries(parsed)) {
    map.set(identityId, { identityId, ...v });
  }
  return map;
}

function parseDevUsers(raw: string | undefined): Map<string, DevUser> {
  const map = new Map<string, DevUser>();
  const parsed = parseJsonEnv<
    Record<string, { password: string; identityId: string }>
  >("OAUTH_DEV_USERS", raw);
  if (!parsed) return map;
  for (const [username, v] of Object.entries(parsed)) {
    map.set(username, { username, password: v.password, identityId: v.identityId });
  }
  return map;
}

function parseTenantLocations(raw: string | undefined): Map<string, string> {
  const map = new Map<string, string>();
  const parsed = parseJsonEnv<Record<string, string>>(
    "MCP_TENANT_LOCATIONS",
    raw,
  );
  if (!parsed) return map;
  for (const [tenantId, locationId] of Object.entries(parsed)) {
    if (tenantId && locationId) map.set(tenantId, locationId);
  }
  return map;
}

/**
 * Secreto del Worker que guarda el token de HighLevel de CADA tenant.
 * Cada cliente tiene su propia Private Integration en su ubicación y su
 * token se pega de panel a panel en SU secreto — nunca se comparten tokens
 * entre tenants ni se leen de parámetros.
 */
const GHL_TOKEN_ENV_BY_TENANT: Record<string, string> = {
  cfsif: "GHL_TENANT_ZERO_ACCESS_TOKEN",
  "brazil-signs": "GHL_BS_ACCESS_TOKEN",
};

function parseGhlAccessTokens(
  env: Record<string, string | undefined>,
): Map<string, string> {
  const map = new Map<string, string>();
  for (const [tenantId, envName] of Object.entries(GHL_TOKEN_ENV_BY_TENANT)) {
    const token = env[envName];
    if (token) map.set(tenantId, token);
  }
  return map;
}

/**
 * Construye la configuración desde un mapa de variables. Por defecto lee
 * `process.env` (Node); el Worker de Cloudflare pasa su objeto `env` (vars
 * + secretos), que tiene la misma forma. La lógica de parseo es idéntica.
 */
export function loadConfig(
  env: Record<string, string | undefined> = process.env,
): AppConfig {
  const port = Number(env.PORT ?? 3000);
  const safePort = Number.isFinite(port) && port > 0 ? port : 3000;
  const publicBaseUrl = (
    env.PUBLIC_BASE_URL ?? `http://localhost:${safePort}`
  ).replace(/\/+$/, "");
  const ttl = Number(env.OAUTH_ACCESS_TOKEN_TTL_SECONDS ?? 3600);
  const ghlAccessTokens = parseGhlAccessTokens(env);
  return {
    port: safePort,
    publicBaseUrl,
    resourceUrl: env.MCP_RESOURCE_URL ?? `${publicBaseUrl}/mcp`,
    accessTokenTtlSeconds:
      Number.isFinite(ttl) && ttl > 0 ? Math.min(ttl, 3600) : 3600,
    signingJwkPrivate: parseJsonEnv<Record<string, unknown>>(
      "OAUTH_JWK_PRIVATE",
      env.OAUTH_JWK_PRIVATE,
    ),
    signingJwkPublic: parseJsonEnv<Record<string, unknown>>(
      "OAUTH_JWK_PUBLIC",
      env.OAUTH_JWK_PUBLIC,
    ),
    identities: parseIdentities(env.OAUTH_IDENTITIES),
    devUsers: parseDevUsers(env.OAUTH_DEV_USERS),
    devTokens: parseDevTokens(env.MCP_DEV_TOKENS),
    auditLogFile: env.MCP_AUDIT_LOG_FILE || undefined,
    registrationAdminToken: env.OAUTH_REGISTRATION_ADMIN_TOKEN || undefined,
    tenantLocations: parseTenantLocations(env.MCP_TENANT_LOCATIONS),
    ghlAccessTokens,
    ghlTenantZeroAccessToken: ghlAccessTokens.get("cfsif"),
    ghlApiBaseUrl: (
      env.GHL_API_BASE_URL ?? "https://services.leadconnectorhq.com"
    ).replace(/\/+$/, ""),
  };
}

/** Scopes que el servidor de autorización conoce. */
export const KNOWN_SCOPES = ["operation:read", "factory:read", "actions:write"];

/**
 * Estado de datos de cada tenant REGISTRADO (presente en tenantLocations):
 * "live" si su token de HighLevel está cargado; "registered-pending-token"
 * si está registrado pero su secreto aún no existe en el Worker. Es lo que
 * /health declara: ningún tenant se disfraza de vivo sin token.
 */
export type TenantDataState = "live" | "registered-pending-token";

export function tenantDataStates(
  config: AppConfig,
): Record<string, TenantDataState> {
  const out: Record<string, TenantDataState> = {};
  for (const tenantId of config.tenantLocations.keys()) {
    out[tenantId] = config.ghlAccessTokens.has(tenantId)
      ? "live"
      : "registered-pending-token";
  }
  return out;
}

/**
 * Scopes máximos por rol en el consentimiento. En la Fase 1 no se emite
 * actions:write (las tools de acción son Fase 2, diseño D3); el rol queda
 * igualmente fijado en el claim cfsif:role.
 */
export function scopesForRole(role: OAuthIdentity["role"]): string[] {
  switch (role) {
    case "owner":
      return ["operation:read", "factory:read"];
    case "team":
      return ["operation:read", "factory:read"];
    case "carriersfy_ops":
      return ["operation:read", "factory:read"];
  }
}
