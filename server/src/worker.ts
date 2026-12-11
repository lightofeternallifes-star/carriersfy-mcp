import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { loadConfig, tenantDataStates, type AppConfig } from "./config.js";
import { resolveTenant } from "./auth.js";
import { loadSigningKeysWeb, type SigningKeys } from "./oauth/jwt.js";
import { InMemoryOAuthStore, type OAuthStore } from "./oauth/store.js";
import { KvOAuthStore, type KvNamespaceLike } from "./oauth/kv-store.js";
import {
  DoOAuthStore,
  type DurableObjectNamespaceLike,
} from "./oauth/do-store.js";

// El Durable Object del almacén OAuth debe ser exportado del módulo
// principal para que wrangler lo enlace (binding OAUTH_DO).
export { OAuthStoreDO } from "./oauth/do-store.js";
import {
  createOAuthHandlers,
  type OAuthRequest,
  type OAuthResponse,
  type OAuthRoute,
} from "./oauth/server.js";
import { SampleDataProvider } from "./data/sample-provider.js";
import { InMemoryHouseStore } from "./data/house-store.js";
import { HybridDataProvider } from "./data/ghl-provider.js";
import { registerReadOnlyTools } from "./tools/register.js";
import { PRIVACY_HTML, SUPPORT_HTML } from "./pages.js";
import { ICON_PNG } from "./icon.js";

/**
 * Entrada de Cloudflare Workers del MCP de Carriersfy (Worker
 * «carriersfy-mcp», Custom Domain mcp.carriersfy.ai — ver wrangler.toml).
 *
 * Es el MISMO servidor de la Fase 1 (Node/Express en src/index.ts) sobre el
 * runtime de Workers: mismas 7 tools de solo lectura, mismo módulo OAuth
 * 2.1 (handlers neutros de src/oauth/server.ts), mismo adaptador de datos
 * multi-tenant (token de HighLevel por tenant, desde su propio secreto).
 * Lo único específico de la plataforma:
 *
 * - Transporte MCP: WebStandardStreamableHTTPServerTransport (Fetch API),
 *   sin estado, un McpServer por petición — igual que en Node.
 * - Firma/verificación JWT RS256: WebCrypto (loadSigningKeysWeb); el JWK
 *   privado entra como secreto del Worker, nunca como archivo.
 * - Configuración: el objeto `env` del Worker (vars + secretos) alimenta
 *   el mismo loadConfig() que en Node lee process.env.
 * - Almacén OAuth COMPARTIDO fuera del isolate: clientes DCR,
 *   autorizaciones pendientes, sesiones de consentimiento, códigos,
 *   refresh tokens y revocaciones viven en un Durable Object global
 *   (binding OAUTH_DO → DoOAuthStore), así el flujo OAuth completo no
 *   depende de que todas las peticiones caigan en el mismo isolate.
 *   (KV quedó descartado por permisos del token — ver do-store.ts y el
 *   RUNBOOK; si el binding MCP_KV aparece, KvOAuthStore tiene prioridad.)
 *   Sin ningún binding (dev local) se cae a InMemoryOAuthStore. El
 *   almacén de la casa sigue en
 *   memoria a propósito: es de SOLO LECTURA, se siembra idéntico desde
 *   fixtures en cada isolate y el flujo OAuth no depende de él entre
 *   peticiones — cada tools/call lee el mismo dato caiga donde caiga.
 *
 * Sin sockets, sin listen(): solo el handler fetch.
 */

/** Bindings del Worker: vars no secretas + secretos (wrangler secret put) + almacén. */
export interface WorkerEnv {
  /** Durable Object global del almacén OAuth (binding OAUTH_DO de wrangler.toml). */
  OAUTH_DO?: DurableObjectNamespaceLike;
  /** Namespace KV del almacén OAuth (solo si el token gana el permiso de KV). */
  MCP_KV?: KvNamespaceLike;
  [key: string]: unknown;
}

interface Runtime {
  config: AppConfig;
  keys: SigningKeys;
  store: OAuthStore;
  storeKind: "kv" | "durable-object" | "memory";
  provider: HybridDataProvider;
  oauthRoutes: OAuthRoute[];
}

// El runtime se construye una vez por isolate y se reutiliza entre
// peticiones (las claves WebCrypto y los almacenes viven en memoria).
let runtimePromise: Promise<Runtime> | null = null;

function getRuntime(env: WorkerEnv): Promise<Runtime> {
  if (!runtimePromise) {
    runtimePromise = (async () => {
      const { MCP_KV, OAUTH_DO, ...stringEnv } = env;
      const config = loadConfig(stringEnv as Record<string, string | undefined>);
      const keys = await loadSigningKeysWeb(config);
      const store: OAuthStore = MCP_KV
        ? new KvOAuthStore(MCP_KV)
        : OAUTH_DO
          ? new DoOAuthStore(OAUTH_DO)
          : new InMemoryOAuthStore();
      const provider = new HybridDataProvider({
        tenantLocations: config.tenantLocations,
        // Token de HighLevel POR TENANT: cada uno lee su propio secreto
        // del Worker (cfsif → GHL_TENANT_ZERO_ACCESS_TOKEN, brazil-signs
        // → GHL_BS_ACCESS_TOKEN; ver GHL_TOKEN_ENV_BY_TENANT en config.ts).
        ghlAccessTokenFor: (tenantId) => config.ghlAccessTokens.get(tenantId),
        ghlBaseUrl: config.ghlApiBaseUrl,
        house: new InMemoryHouseStore(),
        fallback: new SampleDataProvider(),
      });
      return {
        config,
        keys,
        store,
        storeKind: MCP_KV
          ? ("kv" as const)
          : OAUTH_DO
            ? ("durable-object" as const)
            : ("memory" as const),
        provider,
        oauthRoutes: createOAuthHandlers({ config, keys, store }),
      };
    })();
  }
  return runtimePromise;
}

function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

/** Request Fetch → OAuthRequest (el cuerpo se lee una sola vez, aquí). */
async function toOAuthRequest(request: Request, url: URL): Promise<OAuthRequest> {
  const query: Record<string, string | undefined> = {};
  for (const [k, v] of url.searchParams) {
    if (!(k in query)) query[k] = v;
  }
  let body: Record<string, unknown> = {};
  if (request.method === "POST") {
    const contentType = request.headers.get("content-type") ?? "";
    try {
      if (contentType.includes("application/json")) {
        body = ((await request.json()) ?? {}) as Record<string, unknown>;
      } else if (contentType.includes("application/x-www-form-urlencoded")) {
        body = Object.fromEntries(new URLSearchParams(await request.text()));
      }
    } catch {
      body = {};
    }
  }
  return {
    query,
    body,
    header: (name: string) => request.headers.get(name) ?? undefined,
  };
}

/** OAuthResponse → Response Fetch. */
function applyOAuthResponse(out: OAuthResponse): Response {
  if (out.kind === "json") return jsonResponse(out.status, out.body);
  if (out.kind === "html") {
    return new Response(out.body, {
      status: out.status,
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  }
  return new Response(null, {
    status: out.status,
    headers: { location: out.location },
  });
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const rt = await getRuntime(env);
    const { config, keys } = rt;
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method.toUpperCase();

    if (method === "GET" && path === "/health") {
      return jsonResponse(200, {
        ok: true,
        service: "carriersfy-mcp",
        mode: "phase-1",
        runtime: "cloudflare-workers",
        issuer: config.publicBaseUrl,
        resource: config.resourceUrl,
        oauth: "oauth2.1 (registro cerrado + PKCE S256 + refresh rotativo)",
        signingKey: keys.ephemeral ? "ephemeral-dev" : "configured",
        oauthStore: rt.storeKind,
        tenantZeroLive: Boolean(config.ghlTenantZeroAccessToken),
        // Estado de datos por tenant registrado: "live" con su token
        // cargado; "registered-pending-token" si su secreto aún no existe.
        tenants: tenantDataStates(config),
        tools: "read-only",
      });
    }

    // Páginas públicas del servidor (paquete del Claude Connectors
    // Directory): privacidad y soporte específicos del MCP.
    if (method === "GET" && (path === "/privacy" || path === "/support")) {
      return new Response(path === "/privacy" ? PRIVACY_HTML : SUPPORT_HTML, {
        status: 200,
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    }

    // Icono público del servidor (mismo paquete del Directory, que solo
    // acepta iconos por URL pública): los bytes exactos del emblema
    // oficial 512×512 de src/icon.ts, también como favicon. HEAD entra
    // igual: los rastreadores comprueban el icono sin descargarlo (el
    // runtime descarta el cuerpo en las respuestas HEAD).
    if (
      (method === "GET" || method === "HEAD") &&
      (path === "/icon.png" || path === "/favicon.ico")
    ) {
      return new Response(ICON_PNG, {
        status: 200,
        headers: {
          "content-type": "image/png",
          "cache-control": "public, max-age=86400",
        },
      });
    }

    // Servidor de autorización OAuth 2.1 (mismos handlers que en Node).
    const route = rt.oauthRoutes.find(
      (r) => r.method === method && r.path === path,
    );
    if (route) {
      try {
        return applyOAuthResponse(await route.handler(await toOAuthRequest(request, url)));
      } catch (err) {
        console.error("Error atendiendo ruta OAuth:", err);
        return jsonResponse(500, { error: "server_error" });
      }
    }

    // El transporte MCP se atiende en /mcp Y en la raíz: hay conectores
    // de Claude ya creados con la URL raíz (https://mcp.carriersfy.ai) y
    // Claude usa esa URL tal cual como endpoint — si la raíz devolviera
    // 404 al POST initialize, el conector queda en «Server not
    // responding» aunque el OAuth haya cerrado bien (incidente del
    // piloto Brazil Signs, 2026-12-09). El token no depende del path
    // (la validación revisa el JWT, no la ruta), así que servir ambas
    // rutas no toca el OAuth.
    if (path === "/mcp" || path === "/") {
      // En modo sin estado no hay streams iniciados por el servidor:
      // GET/DELETE no aplican (el cliente solo necesita POST).
      if (method !== "POST") {
        return jsonResponse(405, {
          jsonrpc: "2.0",
          error: {
            code: -32000,
            message: "Method not allowed: this server is stateless; use POST /mcp.",
          },
          id: null,
        });
      }

      const ctx = await resolveTenant(
        { header: (name: string) => request.headers.get(name) ?? undefined },
        rt,
      );
      if (!ctx) {
        return jsonResponse(
          401,
          {
            jsonrpc: "2.0",
            error: {
              code: -32001,
              message: "Unauthorized: a valid access token is required.",
            },
            id: null,
          },
          {
            "WWW-Authenticate": `Bearer resource_metadata="${config.publicBaseUrl}/.well-known/oauth-protected-resource"`,
          },
        );
      }

      const server = new McpServer({
        name: "carriersfy-mcp",
        version: "0.2.0",
        title: "Carriersfy SI Factory MCP",
        websiteUrl: "https://carriersfy.ai",
      });
      registerReadOnlyTools(server, ctx, rt.provider, {});

      // Transporte sin estado: cada petición es independiente y el tenant
      // se re-deriva del token en CADA llamada, no solo al conectar.
      const transport = new WebStandardStreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
      });
      try {
        await server.connect(transport);
        return await transport.handleRequest(request);
      } catch (err) {
        console.error("Error atendiendo la petición MCP:", err);
        return jsonResponse(500, {
          jsonrpc: "2.0",
          error: { code: -32603, message: "Internal server error" },
          id: null,
        });
      }
    }

    return jsonResponse(404, { error: "not_found" });
  },
};
