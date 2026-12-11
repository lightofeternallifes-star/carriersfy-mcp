import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import {
  KNOWN_SCOPES,
  scopesForRole,
  type AppConfig,
  type OAuthIdentity,
} from "../config.js";
import { signJwt, verifyJwt, type SigningKeys } from "./jwt.js";
import {
  randomToken,
  sha256,
  type OAuthStore,
  type RegisteredClient,
} from "./store.js";

/**
 * Servidor de autorización OAuth 2.1 del MCP de Carriersfy.
 *
 * Vive en el MISMO proceso/proyecto que el servidor MCP (ruta aprobada B1:
 * un solo motor, el backend de la casa — sin infraestructura paralela).
 *
 * Implementa: metadata RFC 8414, Protected Resource Metadata RFC 9728,
 * registro de clientes cerrado al público (solo administración de la casa), authorization code + PKCE S256
 * (obligatorio), refresh tokens rotativos con detección de reutilización,
 * revocación RFC 7009 y JWKS para validar los access tokens.
 *
 * El tenant NO lo elige el cliente de IA: lo elige el USUARIO en el
 * consentimiento, entre las ubicaciones ligadas a SU identidad, y queda
 * fijado en el claim firmado `cfsif:tenant` del access token (DISENO.md §3).
 *
 * El paso de "login" de esta fase valida contra OAUTH_DEV_USERS (env). En
 * producción ese paso lo sustituye la sesión de la app Carriersfy Connector
 * Platform (la sesión de HighLevel del usuario, que ya sabe qué ubicaciones
 * administra): el consentimiento, el código y el token no cambian.
 *
 * CAPA HTTP: los handlers son NEUTROS de plataforma — reciben un
 * `OAuthRequest` ya parseado (query + body + cabeceras) y devuelven un
 * `OAuthResponse` como valor. Node los sirve con el adaptador Express
 * (`express-adapter.ts`) y Cloudflare Workers con el adaptador Fetch de
 * `src/worker.ts`. La lógica OAuth es exactamente la misma en ambos.
 */

const esc = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => {
    switch (c) {
      case "&": return "&amp;";
      case "<": return "&lt;";
      case ">": return "&gt;";
      case '"': return "&quot;";
      default: return "&#39;";
    }
  });

const page = (title: string, body: string): string => `<!doctype html>
<html lang="es"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} — Carriersfy SI Factory</title>
<style>body{font-family:system-ui,sans-serif;max-width:30rem;margin:3rem auto;padding:0 1rem;color:#111}
.card{border:1px solid #ddd;border-radius:12px;padding:1.5rem}label{display:block;margin:.8rem 0 .3rem}
input[type=text],input[type=password]{width:100%;padding:.6rem;border:1px solid #bbb;border-radius:8px}
button{margin-top:1.2rem;width:100%;padding:.7rem;border:0;border-radius:8px;background:#0b5fff;color:#fff;font-weight:600}
.radio{border:1px solid #ddd;border-radius:8px;padding:.7rem;margin:.5rem 0}
small{color:#555}</style></head>
<body><div class="card"><h2>${esc(title)}</h2>${body}</div>
<p><small>Carriersfy SI Factory · MCP</small></p></body></html>`;

export interface OAuthDeps {
  config: AppConfig;
  keys: SigningKeys;
  store: OAuthStore;
}

/** Petición HTTP ya parseada, igual para Express (Node) y Fetch (Workers). */
export interface OAuthRequest {
  /** Query string aplanada: primer valor por clave. */
  query: Record<string, string | undefined>;
  /** Cuerpo ya parseado (JSON o application/x-www-form-urlencoded). */
  body: Record<string, unknown>;
  header(name: string): string | undefined;
}

/** Respuesta HTTP como valor: el adaptador de cada plataforma la materializa. */
export type OAuthResponse =
  | { kind: "json"; status: number; body: unknown }
  | { kind: "html"; status: number; body: string }
  | { kind: "redirect"; status: 302; location: string };

export interface OAuthRoute {
  method: "GET" | "POST";
  path: string;
  handler: (req: OAuthRequest) => Promise<OAuthResponse>;
}

const json = (status: number, body: unknown): OAuthResponse => ({
  kind: "json",
  status,
  body,
});
const htmlPage = (status: number, body: string): OAuthResponse => ({
  kind: "html",
  status,
  body,
});
const redirectTo = (location: string): OAuthResponse => ({
  kind: "redirect",
  status: 302,
  location,
});

export function createOAuthHandlers(deps: OAuthDeps): OAuthRoute[] {
  const { config, keys, store } = deps;
  const issuer = config.publicBaseUrl;

  const routes: OAuthRoute[] = [];
  const get = (
    path: string,
    handler: (req: OAuthRequest) => OAuthResponse | Promise<OAuthResponse>,
  ) => {
    routes.push({ method: "GET", path, handler: async (req) => handler(req) });
  };
  const post = (
    path: string,
    handler: (req: OAuthRequest) => OAuthResponse | Promise<OAuthResponse>,
  ) => {
    routes.push({ method: "POST", path, handler: async (req) => handler(req) });
  };

  // ── Descubrimiento ──────────────────────────────────────────────────────
  get("/.well-known/oauth-authorization-server", () =>
    json(200, {
      issuer,
      authorization_endpoint: `${issuer}/oauth/authorize`,
      token_endpoint: `${issuer}/oauth/token`,
      revocation_endpoint: `${issuer}/oauth/revoke`,
      jwks_uri: `${issuer}/oauth/jwks.json`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: ["S256"],
      scopes_supported: KNOWN_SCOPES,
      token_endpoint_auth_methods_supported: [
        "none",
        "client_secret_basic",
        "client_secret_post",
      ],
    }),
  );

  const protectedResource = (): OAuthResponse =>
    json(200, {
      resource: config.resourceUrl,
      authorization_servers: [issuer],
      scopes_supported: KNOWN_SCOPES,
      bearer_methods_supported: ["header"],
      resource_name: "Carriersfy SI Factory MCP",
    });
  get("/.well-known/oauth-protected-resource", protectedResource);
  get("/.well-known/oauth-protected-resource/mcp", protectedResource);

  get("/oauth/jwks.json", () => json(200, { keys: [keys.publicJwk] }));

  // ── Registro de clientes: CERRADO al público ────────────────────────────
  // Decisión de Juan (2026-12-08) tras la auditoría OAuth/DCR: el DCR
  // abierto era el eslabón raíz del ataque de Salt Labs (cualquiera podía
  // registrar un cliente con el nombre que quisiera y su propio redirect).
  // Desde este cierre, los clientes los crea SOLO la casa presentando el
  // token de administración (secreto OAUTH_REGISTRATION_ADMIN_TOKEN, como
  // Bearer) y la llave se entrega al cliente (modelo Brazil Signs). Sin el
  // secreto configurado, el endpoint responde 404: no existe. Los clientes
  // ya registrados NO se tocan: autorización, login, consentimiento, token
  // y revocación siguen exactamente igual. Y ningún cliente nuevo recibe
  // scopes de escritura: el alta es siempre de SOLO LECTURA.
  const READ_ONLY_SCOPES = KNOWN_SCOPES.filter((s) => !s.includes("write"));
  const registrationAuthorized = (req: OAuthRequest): boolean => {
    const expected = config.registrationAdminToken;
    if (!expected) return false;
    const authz = req.header("authorization") ?? "";
    if (!authz.startsWith("Bearer ")) return false;
    const presented = Buffer.from(authz.slice("Bearer ".length));
    const expectedBuf = Buffer.from(expected);
    return (
      presented.length === expectedBuf.length &&
      timingSafeEqual(presented, expectedBuf)
    );
  };
  const registrationClosed = (): OAuthResponse | undefined =>
    config.registrationAdminToken
      ? undefined
      : json(404, {
          error: "not_found",
          error_description: "El registro de clientes está cerrado.",
        });
  const registrationForbidden = (): OAuthResponse =>
    json(401, {
      error: "unauthorized",
      error_description:
        "La administración de clientes requiere el token de administración de la casa.",
    });

  post("/oauth/register", async (req) => {
    const closed = registrationClosed();
    if (closed) return closed;
    if (!registrationAuthorized(req)) return registrationForbidden();
    const body = (req.body ?? {}) as Record<string, unknown>;
    const redirectUris = Array.isArray(body.redirect_uris)
      ? body.redirect_uris.filter((u): u is string => typeof u === "string")
      : [];
    if (redirectUris.length === 0) {
      return json(400, {
        error: "invalid_redirect_uri",
        error_description: "redirect_uris es obligatorio y no puede estar vacío.",
      });
    }
    for (const uri of redirectUris) {
      let parsed: URL;
      try {
        parsed = new URL(uri);
      } catch {
        return json(400, {
          error: "invalid_redirect_uri",
          error_description: `URI no válida: ${uri}`,
        });
      }
      if (parsed.protocol !== "https:" && parsed.hostname !== "localhost" && parsed.hostname !== "127.0.0.1") {
        return json(400, {
          error: "invalid_redirect_uri",
          error_description: "Solo se aceptan redirect_uris https (o localhost en desarrollo).",
        });
      }
    }
    const authMethod =
      typeof body.token_endpoint_auth_method === "string"
        ? body.token_endpoint_auth_method
        : "none";
    const wantsSecret = authMethod === "client_secret_basic" || authMethod === "client_secret_post";
    const secret = wantsSecret ? randomToken(32) : undefined;
    // client_id explícito (SOLO por esta vía administrativa): hace falta
    // cuando la aplicación del cliente ya quedó configurada con un ID
    // concreto antes del alta — p. ej., el conector de Claude del piloto
    // Brazil Signs, donde la usuaria tecleó como Client ID la llave que
    // se le entregó (su usuario del piloto). Sin este campo, el alta
    // genera `cfsif_<uuid>` como siempre. Formato conservador (seguro en
    // URL, sin «/» ni espacios) y sin pisar un cliente ya registrado.
    let explicitClientId: string | undefined;
    if (body.client_id !== undefined) {
      if (
        typeof body.client_id !== "string" ||
        !/^[A-Za-z0-9._~-]{3,128}$/.test(body.client_id)
      ) {
        return json(400, {
          error: "invalid_client_metadata",
          error_description:
            "client_id explícito no válido (3–128 caracteres: letras, dígitos, . _ ~ -).",
        });
      }
      explicitClientId = body.client_id;
      if (await store.getClient(explicitClientId)) {
        return json(409, {
          error: "invalid_client_metadata",
          error_description: "Ese client_id ya está registrado.",
        });
      }
    }
    // Alta administrativa: SOLO LECTURA siempre. Lo pedido se cruza con
    // los scopes de lectura; sin scope pedido, el alta lleva solo lectura.
    const requestedScopes = typeof body.scope === "string"
      ? body.scope.split(" ").filter((s) => READ_ONLY_SCOPES.includes(s))
      : [...READ_ONLY_SCOPES];
    const client = await store.registerClient({
      ...(explicitClientId ? { clientId: explicitClientId } : {}),
      clientSecretHash: secret ? sha256(secret) : undefined,
      clientName: typeof body.client_name === "string" ? body.client_name : undefined,
      redirectUris,
      grantTypes: ["authorization_code", "refresh_token"],
      scopes: requestedScopes.length ? requestedScopes : [...READ_ONLY_SCOPES],
    });
    return json(201, {
      client_id: client.clientId,
      ...(secret ? { client_secret: secret } : {}),
      client_name: client.clientName,
      redirect_uris: client.redirectUris,
      grant_types: client.grantTypes,
      response_types: ["code"],
      scope: client.scopes.join(" "),
      token_endpoint_auth_method: authMethod,
    });
  });

  // ── Administración: baja de un cliente registrado ───────────────────────
  // Misma compuerta que el alta (token de administración de la casa).
  // Sirve para retirar clientes de prueba o dados de baja sin tocar el
  // almacén a mano. No revoca tokens ya emitidos: la baja impide NUEVAS
  // autorizaciones de ese cliente.
  post("/oauth/admin/delete-client", async (req) => {
    const closed = registrationClosed();
    if (closed) return closed;
    if (!registrationAuthorized(req)) return registrationForbidden();
    const body = (req.body ?? {}) as Record<string, unknown>;
    const clientId = typeof body.client_id === "string" ? body.client_id : "";
    if (!clientId) {
      return json(400, {
        error: "invalid_request",
        error_description: "client_id es obligatorio.",
      });
    }
    const deleted = await store.deleteClient(clientId);
    return json(200, { deleted, client_id: clientId });
  });

  // ── Autorización: validación + pantalla de login ────────────────────────
  get("/oauth/authorize", async (req) => {
    const q = req.query;
    const clientId = String(q.client_id ?? "");
    const redirectUri = String(q.redirect_uri ?? "");
    const client = await store.getClient(clientId);
    if (!client || !client.redirectUris.includes(redirectUri)) {
      // Nunca redirigir a una URI no validada.
      return htmlPage(400, page("Solicitud no válida",
        `<p>El cliente o la dirección de retorno no están registrados.</p>`));
    }
    const fail = (error: string, description: string): OAuthResponse => {
      const url = new URL(redirectUri);
      url.searchParams.set("error", error);
      url.searchParams.set("error_description", description);
      if (typeof q.state === "string") url.searchParams.set("state", q.state);
      return redirectTo(url.toString());
    };
    if (q.response_type !== "code") {
      return fail("unsupported_response_type", "Solo se admite response_type=code.");
    }
    const codeChallenge = String(q.code_challenge ?? "");
    if (!codeChallenge || q.code_challenge_method !== "S256") {
      return fail("invalid_request", "PKCE con S256 es obligatorio.");
    }
    const requestedScopes = typeof q.scope === "string"
      ? q.scope.split(" ").filter(Boolean)
      : [];
    if (requestedScopes.some((s) => !KNOWN_SCOPES.includes(s))) {
      return fail("invalid_scope", "Scope desconocido.");
    }
    const pendingId = randomUUID();
    await store.putPending({
      id: pendingId,
      clientId,
      redirectUri,
      scope: requestedScopes,
      codeChallenge,
      state: typeof q.state === "string" ? q.state : undefined,
      nonce: typeof q.nonce === "string" ? q.nonce : undefined,
      expiresAt: Date.now() + 10 * 60_000,
    });
    return htmlPage(200, page("Conectar tu Empleado Digital", `
      <p>Una aplicación de IA (${esc(client.clientName ?? "cliente MCP")}) quiere conectarse
      a <strong>Carriersfy SI Factory</strong> para consultar la operación de tu negocio.</p>
      <form method="post" action="/oauth/login">
        <input type="hidden" name="pending_id" value="${esc(pendingId)}">
        <label>Usuario</label>
        <input type="text" name="username" autocomplete="username" required>
        <label>Contraseña</label>
        <input type="password" name="password" autocomplete="current-password" required>
        <button type="submit">Continuar</button>
      </form>
      <p><small>En producción, este paso usa tu sesión de HighLevel a través de la
      app Carriersfy Connector Platform.</small></p>`));
  });

  // ── Login local → sesión de consentimiento ──────────────────────────────
  post("/oauth/login", async (req) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const pendingId = String(body.pending_id ?? "");
    const username = String(body.username ?? "");
    const password = String(body.password ?? "");
    const user = config.devUsers.get(username);
    const expectedBuf = Buffer.from(user?.password ?? "");
    const presentedBuf = Buffer.from(password);
    const passwordOk =
      user !== undefined &&
      expectedBuf.length === presentedBuf.length &&
      timingSafeEqual(expectedBuf, presentedBuf);
    if (!user || !passwordOk) {
      return htmlPage(401, page("Datos incorrectos",
        `<p>Usuario o contraseña no válidos. Vuelve a intentarlo desde la aplicación de IA.</p>`));
    }
    const identity = config.identities.get(user.identityId);
    if (!identity || identity.locations.length === 0) {
      return htmlPage(403, page("Sin ubicaciones",
        `<p>Tu usuario no tiene ninguna ubicación de Carriersfy ligada todavía.</p>`));
    }
    const consentId = randomUUID();
    await store.putConsentSession({
      id: consentId,
      pendingId,
      identityId: identity.identityId,
      expiresAt: Date.now() + 10 * 60_000,
    });
    const locationRadios = identity.locations
      .map(
        (loc, i) => `<div class="radio"><label style="margin:0">
          <input type="radio" name="location_id" value="${esc(loc.locationId)}" ${i === 0 ? "checked" : ""}>
          <strong>${esc(loc.businessName)}</strong><br>
          <small>Ubicación ${esc(loc.locationId)}</small></label></div>`,
      )
      .join("");
    return htmlPage(200, page("Elige tu negocio", `
      <p>Hola, <strong>${esc(identity.displayName)}</strong>. Elige qué negocio
      podrá consultar la aplicación de IA. Solo podrá ver ESE negocio: la
      ubicación queda fijada en el token firmado.</p>
      <form method="post" action="/oauth/consent">
        <input type="hidden" name="consent_id" value="${esc(consentId)}">
        ${locationRadios}
        <button type="submit" name="approve" value="1">Autorizar acceso de solo lectura</button>
        <button type="submit" name="approve" value="0" style="background:#eee;color:#111">Cancelar</button>
      </form>`));
  });

  // ── Consentimiento → código de autorización ─────────────────────────────
  post("/oauth/consent", async (req) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const consentId = String(body.consent_id ?? "");
    const session = await store.takeConsentSession(consentId);
    if (!session) {
      return htmlPage(400, page("Sesión expirada",
        `<p>La solicitud expiró. Vuelve a empezar desde la aplicación de IA.</p>`));
    }
    const pending = await store.takePending(session.pendingId);
    if (!pending) {
      return htmlPage(400, page("Solicitud expirada",
        `<p>La solicitud de autorización expiró o ya fue usada.</p>`));
    }
    const redirect = new URL(pending.redirectUri);
    if (String(body.approve ?? "") !== "1") {
      redirect.searchParams.set("error", "access_denied");
      if (pending.state) redirect.searchParams.set("state", pending.state);
      return redirectTo(redirect.toString());
    }
    const identity = config.identities.get(session.identityId) as OAuthIdentity;
    const locationId = String(body.location_id ?? "");
    const binding = identity.locations.find((l) => l.locationId === locationId);
    if (!binding) {
      // La ubicación elegida no pertenece a la identidad: jamás se emite.
      return htmlPage(403, page("Ubicación no autorizada",
        `<p>Esa ubicación no está ligada a tu usuario.</p>`));
    }
    const roleScopes = scopesForRole(identity.role);
    const client = (await store.getClient(pending.clientId)) as RegisteredClient;
    const granted = (pending.scope.length ? pending.scope : roleScopes).filter(
      (s) => roleScopes.includes(s) && client.scopes.includes(s),
    );
    const code = randomToken(32);
    await store.putCode({
      code,
      clientId: pending.clientId,
      redirectUri: pending.redirectUri,
      identityId: identity.identityId,
      tenantId: binding.tenantId,
      locationId: binding.locationId,
      role: identity.role,
      scope: granted,
      codeChallenge: pending.codeChallenge,
      expiresAt: Date.now() + 5 * 60_000,
      used: false,
    });
    redirect.searchParams.set("code", code);
    if (pending.state) redirect.searchParams.set("state", pending.state);
    return redirectTo(redirect.toString());
  });

  // ── Emisión de tokens ───────────────────────────────────────────────────
  async function issueTokens(args: {
    clientId: string;
    identityId: string;
    tenantId: string;
    locationId: string;
    role: "owner" | "team" | "carriersfy_ops";
    scope: string[];
    familyId?: string;
  }): Promise<{ body: Record<string, unknown> }> {
    const familyId = args.familyId ?? randomUUID();
    const now = Math.floor(Date.now() / 1000);
    const jti = randomUUID();
    const claims: Record<string, unknown> = {
      iss: issuer,
      sub: args.identityId,
      aud: config.resourceUrl,
      iat: now,
      exp: now + config.accessTokenTtlSeconds,
      jti,
      scope: args.scope.join(" "),
      "cfsif:tenant": args.tenantId,
      "cfsif:location": args.locationId,
      "cfsif:role": args.role,
    };
    const accessToken = await signJwt(keys, claims);
    await store.noteAccessJti(familyId, jti);
    const refreshToken = randomToken(48);
    await store.putRefresh({
      tokenHash: sha256(refreshToken),
      familyId,
      clientId: args.clientId,
      identityId: args.identityId,
      tenantId: args.tenantId,
      locationId: args.locationId,
      role: args.role,
      scope: args.scope,
      expiresAt: Date.now() + 30 * 24 * 3600_000,
      used: false,
      revoked: false,
    });
    return {
      body: {
        access_token: accessToken,
        token_type: "Bearer",
        expires_in: config.accessTokenTtlSeconds,
        refresh_token: refreshToken,
        scope: args.scope.join(" "),
      },
    };
  }

  async function authenticateClient(req: OAuthRequest): Promise<RegisteredClient | undefined> {
    const body = (req.body ?? {}) as Record<string, unknown>;
    let clientId = typeof body.client_id === "string" ? body.client_id : "";
    let clientSecret = typeof body.client_secret === "string" ? body.client_secret : "";
    const authz = req.header("authorization");
    if (authz?.startsWith("Basic ")) {
      const decoded = Buffer.from(authz.slice(6), "base64").toString("utf8");
      const idx = decoded.indexOf(":");
      if (idx >= 0) {
        clientId = decodeURIComponent(decoded.slice(0, idx));
        clientSecret = decodeURIComponent(decoded.slice(idx + 1));
      }
    }
    const client = clientId ? await store.getClient(clientId) : undefined;
    if (!client) return undefined;
    if (client.clientSecretHash) {
      const presented = sha256(clientSecret);
      const ok =
        presented.length === client.clientSecretHash.length &&
        timingSafeEqual(Buffer.from(presented), Buffer.from(client.clientSecretHash));
      if (!ok) return undefined;
    }
    return client;
  }

  post("/oauth/token", async (req) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const grantType = String(body.grant_type ?? "");
    const client = await authenticateClient(req);
    if (!client) {
      return json(401, { error: "invalid_client" });
    }

    if (grantType === "authorization_code") {
      const code = await store.takeCode(String(body.code ?? ""));
      if (!code || code.clientId !== client.clientId) {
        return json(400, { error: "invalid_grant" });
      }
      if (String(body.redirect_uri ?? "") !== code.redirectUri) {
        return json(400, { error: "invalid_grant", error_description: "redirect_uri no coincide." });
      }
      const verifier = String(body.code_verifier ?? "");
      const computed = createHash("sha256").update(verifier).digest("base64url");
      if (!verifier || computed !== code.codeChallenge) {
        return json(400, { error: "invalid_grant", error_description: "PKCE no válido." });
      }
      const { body: tokenBody } = await issueTokens({
        clientId: client.clientId,
        identityId: code.identityId,
        tenantId: code.tenantId,
        locationId: code.locationId,
        role: code.role,
        scope: code.scope,
      });
      return json(200, tokenBody);
    }

    if (grantType === "refresh_token") {
      const presented = String(body.refresh_token ?? "");
      const record = await store.getRefreshByHash(sha256(presented));
      if (!record || record.clientId !== client.clientId || record.revoked || record.expiresAt <= Date.now()) {
        return json(400, { error: "invalid_grant" });
      }
      if (record.used) {
        // Reutilización de un refresh token ya rotado: posible robo.
        // Se revoca la familia entera (refresh + access JTIs emitidos).
        await store.revokeFamily(record.familyId);
        return json(400, { error: "invalid_grant", error_description: "Refresh token reutilizado: familia revocada." });
      }
      await store.markRefreshUsed(record.tokenHash);
      const { body: tokenBody } = await issueTokens({
        clientId: client.clientId,
        identityId: record.identityId,
        tenantId: record.tenantId,
        locationId: record.locationId,
        role: record.role,
        scope: record.scope,
        familyId: record.familyId,
      });
      return json(200, tokenBody);
    }

    return json(400, { error: "unsupported_grant_type" });
  });

  // ── Revocación (RFC 7009) ───────────────────────────────────────────────
  post("/oauth/revoke", async (req) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const token = String(body.token ?? "");
    if (token) {
      const record = await store.getRefreshByHash(sha256(token));
      if (record) {
        await store.revokeFamily(record.familyId);
      } else {
        // ¿Access token JWT? Solo se revoca su jti si la FIRMA verifica como
        // nuestra (un token expirado ya es inútil; uno con firma falsa, ruido).
        try {
          const { claims } = await verifyJwt(token, keys, {
            issuer,
            audience: config.resourceUrl,
          });
          if (typeof claims.jti === "string") await store.revokeJti(claims.jti);
        } catch {
          // Firma inválida o token expirado: la revocación responde 200 (RFC 7009).
        }
      }
    }
    return json(200, {});
  });

  return routes;
}
