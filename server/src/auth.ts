import type { AppConfig } from "./config.js";
import { looksLikeJwt, verifyJwt, type SigningKeys } from "./oauth/jwt.js";
import type { OAuthStore } from "./oauth/store.js";

/**
 * Contexto de autenticación de una petición.
 *
 * REGLA DE ORO DEL MCP DE CARRIERSFY: el tenant (la ubicación del cliente)
 * se deriva SIEMPRE del token presentado, nunca de parámetros de la petición
 * ni del cuerpo de la llamada a una tool. Ninguna tool acepta un tenantId o
 * locationId: el servidor lo inyecta desde este contexto.
 */
export interface TenantContext {
  tenantId: string;
  /** Ubicación de HighLevel ligada al tenant (claim cfsif:location). */
  locationId?: string;
  role: "owner" | "team" | "carriersfy_ops";
  /** Identidad del usuario (claim sub). En tokens de desarrollo, "dev". */
  identityId: string;
  /** Scopes concedidos (claim scope). Las tools se registran solo si su scope está aquí. */
  scopes: string[];
  /** Cómo se resolvió el tenant: "oauth2.1-jwt" en producción; "dev-token" solo en local. */
  via: string;
}

export interface AuthDeps {
  config: AppConfig;
  keys: SigningKeys;
  store: OAuthStore;
}

/**
 * Fuente de cabeceras HTTP, estructural a propósito: la satisface tanto la
 * Request de Express (Node) como un adaptador de 3 líneas sobre la Request
 * Fetch de Workers. Este módulo no depende de ningún framework.
 */
export interface HeaderSource {
  header(name: string): string | undefined;
}

const READ_SCOPES = ["operation:read", "factory:read"];

/**
 * Resuelve el tenant a partir del header Authorization: Bearer <token>.
 * Devuelve null si no hay token o no es válido (el llamador responde 401).
 *
 * Vía principal (Fase 1 completa): access token OAuth 2.1 — JWT RS256 cuya
 * firma se valida contra nuestra clave pública, con iss/aud/exp correctos
 * y jti no revocado. El tenant sale del claim FIRMADO `cfsif:tenant`.
 *
 * Vía heredada del andamiaje: si MCP_DEV_TOKENS está definido (solo local),
 * un token opaco del mapa resuelve como antes. En producción esa variable
 * no existe y la vía está muerta.
 */
export async function resolveTenant(
  req: HeaderSource,
  deps: AuthDeps,
): Promise<TenantContext | null> {
  const header = req.header("authorization");
  if (!header || !header.startsWith("Bearer ")) return null;
  const token = header.slice("Bearer ".length).trim();
  if (!token) return null;

  if (looksLikeJwt(token)) {
    try {
      const { claims } = await verifyJwt(token, deps.keys, {
        issuer: deps.config.publicBaseUrl,
        audience: deps.config.resourceUrl,
      });
      const tenantId = claims["cfsif:tenant"];
      const role = claims["cfsif:role"];
      if (typeof tenantId !== "string" || !tenantId) return null;
      if (role !== "owner" && role !== "team" && role !== "carriersfy_ops")
        return null;
      if (typeof claims.jti === "string" && (await deps.store.isJtiRevoked(claims.jti)))
        return null;
      const scopeClaim = typeof claims.scope === "string" ? claims.scope : "";
      return {
        tenantId,
        locationId:
          typeof claims["cfsif:location"] === "string"
            ? (claims["cfsif:location"] as string)
            : undefined,
        role,
        identityId: typeof claims.sub === "string" ? claims.sub : "unknown",
        scopes: scopeClaim.split(" ").filter(Boolean),
        via: "oauth2.1-jwt",
      };
    } catch {
      return null;
    }
  }

  // Solo local: mapa de tokens de desarrollo del andamiaje original.
  if (deps.config.devTokens.size > 0) {
    const tenantId = deps.config.devTokens.get(token);
    if (tenantId) {
      return {
        tenantId,
        role: "owner",
        identityId: "dev",
        scopes: [...READ_SCOPES],
        via: "dev-token",
      };
    }
  }
  return null;
}
