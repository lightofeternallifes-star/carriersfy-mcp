import { appendFileSync } from "node:fs";
import express, { type Request, type Response } from "express";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { loadConfig, tenantDataStates } from "./config.js";
import { resolveTenant } from "./auth.js";
import { loadSigningKeys } from "./oauth/jwt.js";
import { InMemoryOAuthStore } from "./oauth/store.js";
import { createOAuthRouter } from "./oauth/express-adapter.js";
import { SampleDataProvider } from "./data/sample-provider.js";
import { InMemoryHouseStore } from "./data/house-store.js";
import { HybridDataProvider } from "./data/ghl-provider.js";
import { registerReadOnlyTools } from "./tools/register.js";

/**
 * MCP de Carriersfy SI Factory — servidor remoto (Streamable HTTP) +
 * servidor de autorización OAuth 2.1 en el MISMO proceso (ruta B1 aprobada:
 * un solo motor, el backend de la casa; sin infraestructura paralela).
 *
 * Fase 1 completa (local): las 7 tools de solo lectura se sirven con el
 * tenant derivado del claim firmado `cfsif:tenant` del access token. Los
 * datos del CRM se leen en vivo de HighLevel para los tenants con token de
 * ubicación (cada uno, su propio secreto); los datos de la
 * casa salen de su almacén (destino: Supabase). Un tenant demo sin token
 * cae a datos de ejemplo y la envoltura lo declara ("sample"); un tenant
 * real registrado aún sin token responde sin datos, con la misma etiqueta.
 */

const config = loadConfig();
const keys = loadSigningKeys(config);
const store = new InMemoryOAuthStore();

const provider = new HybridDataProvider({
  tenantLocations: config.tenantLocations,
  // Token de HighLevel POR TENANT: cada uno lee su propio secreto
  // (cfsif → GHL_TENANT_ZERO_ACCESS_TOKEN, brazil-signs → GHL_BS_ACCESS_TOKEN).
  ghlAccessTokenFor: (tenantId) => config.ghlAccessTokens.get(tenantId),
  ghlBaseUrl: config.ghlApiBaseUrl,
  house: new InMemoryHouseStore(),
  fallback: new SampleDataProvider(),
});

const app = express();
app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: false, limit: "64kb" }));

app.get("/health", (_req: Request, res: Response) => {
  res.json({
    ok: true,
    service: "carriersfy-mcp",
    mode: "phase-1",
    issuer: config.publicBaseUrl,
    resource: config.resourceUrl,
    oauth: "oauth2.1 (registro cerrado + PKCE S256 + refresh rotativo)",
    signingKey: keys.ephemeral ? "ephemeral-dev" : "configured",
    tenantZeroLive: Boolean(config.ghlTenantZeroAccessToken),
    tenants: tenantDataStates(config),
    tools: "read-only",
  });
});

// Servidor de autorización OAuth 2.1 (mismo proceso — B1).
app.use(createOAuthRouter({ config, keys, store }));

function unauthorized(res: Response) {
  res.setHeader(
    "WWW-Authenticate",
    `Bearer resource_metadata="${config.publicBaseUrl}/.well-known/oauth-protected-resource"`,
  );
  res.status(401).json({
    jsonrpc: "2.0",
    error: {
      code: -32001,
      message: "Unauthorized: a valid access token is required.",
    },
    id: null,
  });
}

app.post("/mcp", async (req: Request, res: Response) => {
  const ctx = await resolveTenant(req, { config, keys, store });
  if (!ctx) {
    unauthorized(res);
    return;
  }

  const server = new McpServer({
    name: "carriersfy-mcp",
    version: "0.2.0",
    title: "Carriersfy SI Factory MCP",
    websiteUrl: "https://carriersfy.ai",
  });
  registerReadOnlyTools(server, ctx, provider, {
    auditSink: config.auditLogFile
      ? (line) => appendFileSync(config.auditLogFile as string, line + "\n")
      : undefined,
  });

  // Transporte sin estado: cada petición es independiente y el tenant se
  // re-deriva del token en CADA llamada, no solo al conectar.
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
  });
  res.on("close", () => {
    void transport.close();
    void server.close();
  });

  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (err) {
    console.error("Error atendiendo la petición MCP:", err);
    if (!res.headersSent) {
      res.status(500).json({
        jsonrpc: "2.0",
        error: { code: -32603, message: "Internal server error" },
        id: null,
      });
    }
  }
});

// En modo sin estado no hay streams iniciados por el servidor: GET/DELETE
// no aplican (el cliente solo necesita POST).
const methodNotAllowed = (_req: Request, res: Response) => {
  res.status(405).json({
    jsonrpc: "2.0",
    error: {
      code: -32000,
      message: "Method not allowed: this server is stateless; use POST /mcp.",
    },
    id: null,
  });
};
app.get("/mcp", methodNotAllowed);
app.delete("/mcp", methodNotAllowed);

app.listen(config.port, () => {
  console.log(`carriersfy-mcp escuchando en ${config.publicBaseUrl} (puerto ${config.port})`);
  console.log(`issuer OAuth: ${config.publicBaseUrl} · recurso: ${config.resourceUrl}`);
  if (keys.ephemeral) {
    console.warn(
      "AVISO: clave de firma EFÍMERA (dev). Define OAUTH_JWK_PRIVATE/OAUTH_JWK_PUBLIC en producción.",
    );
  }
  console.log(
    `identidades OAuth cargadas: ${config.identities.size} · usuarios locales: ${config.devUsers.size}`,
  );
  for (const [tenantId, state] of Object.entries(tenantDataStates(config))) {
    console.log(
      state === "live"
        ? `tenant ${tenantId}: datos del CRM EN VIVO vía API de HighLevel.`
        : `tenant ${tenantId}: registrado SIN token de HighLevel — tools del CRM sin datos (declarado en cada respuesta).`,
    );
  }
  if (config.devTokens.size > 0) {
    console.warn(
      "AVISO: MCP_DEV_TOKENS definido — la vía de tokens de desarrollo del andamiaje sigue activa (solo local).",
    );
  }
});
