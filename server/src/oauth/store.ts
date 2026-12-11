import { createHash, randomBytes, randomUUID } from "node:crypto";

/**
 * Almacén del servidor de autorización OAuth 2.1.
 *
 * La interfaz es el contrato y es ASÍNCRONA (todas las operaciones devuelven
 * promesas): el respaldo de producción es Cloudflare KV (ver kv-store.ts),
 * que no tiene API síncrona. Implementaciones:
 *  - InMemoryOAuthStore (esta archivo): desarrollo, Node y pruebas de
 *    aislamiento — un solo proceso/isolate es el único emisor/validador.
 *  - KvOAuthStore (kv-store.ts): producción en Workers — compartido entre
 *    isolates, para que el flujo DCR → authorize → login → consent → token
 *    no dependa de caer siempre en el mismo isolate.
 * El cambio de respaldo no toca ni las rutas ni el contrato resolveTenant().
 */

export interface RegisteredClient {
  clientId: string;
  clientSecretHash?: string; // ausente = cliente público (auth "none" + PKCE)
  clientName?: string;
  redirectUris: string[];
  grantTypes: string[];
  scopes: string[];
  createdAt: number;
}

export interface PendingAuthorization {
  id: string;
  clientId: string;
  redirectUri: string;
  scope: string[]; // scopes pedidos por el cliente de IA
  codeChallenge: string;
  state?: string;
  nonce?: string;
  expiresAt: number;
}

export interface AuthorizationCode {
  code: string;
  clientId: string;
  redirectUri: string;
  identityId: string;
  tenantId: string;
  locationId: string;
  role: "owner" | "team" | "carriersfy_ops";
  scope: string[];
  codeChallenge: string;
  expiresAt: number;
  used: boolean;
}

export interface RefreshTokenRecord {
  tokenHash: string;
  familyId: string;
  clientId: string;
  identityId: string;
  tenantId: string;
  locationId: string;
  role: "owner" | "team" | "carriersfy_ops";
  scope: string[];
  expiresAt: number;
  used: boolean;
  revoked: boolean;
}

/**
 * Sesión de consentimiento: nace en el login (POST /oauth/login) y se
 * consume en el consentimiento (POST /oauth/consent). Vive en el almacén
 * (no en un Map del proceso) porque login y consent son peticiones HTTP
 * distintas que en Workers pueden caer en isolates distintos.
 */
export interface ConsentSession {
  id: string;
  pendingId: string;
  identityId: string;
  expiresAt: number;
}

/**
 * Entrada del alta de cliente. `clientId` es opcional: sin él se genera
 * `cfsif_<uuid>`. Solo el alta ADMINISTRATIVA puede fijarlo (ver server.ts):
 * hace falta para clientes cuyo ID ya quedó configurado en la aplicación
 * del cliente (p. ej., el conector de Claude del piloto Brazil Signs,
 * cuyo client_id tecleó la propia usuaria desde la llave entregada).
 */
export type RegisterClientInput = Omit<
  RegisteredClient,
  "clientId" | "createdAt"
> & { clientId?: string };

export interface OAuthStore {
  registerClient(c: RegisterClientInput): Promise<RegisteredClient>;
  getClient(clientId: string): Promise<RegisteredClient | undefined>;
  /** Baja de un cliente registrado: true si existía. No toca tokens emitidos. */
  deleteClient(clientId: string): Promise<boolean>;
  putPending(p: PendingAuthorization): Promise<void>;
  takePending(id: string): Promise<PendingAuthorization | undefined>;
  putConsentSession(s: ConsentSession): Promise<void>;
  takeConsentSession(id: string): Promise<ConsentSession | undefined>;
  putCode(c: AuthorizationCode): Promise<void>;
  takeCode(code: string): Promise<AuthorizationCode | undefined>;
  putRefresh(r: RefreshTokenRecord): Promise<void>;
  getRefreshByHash(hash: string): Promise<RefreshTokenRecord | undefined>;
  markRefreshUsed(hash: string): Promise<void>;
  revokeFamily(familyId: string): Promise<void>;
  revokeJti(jti: string): Promise<void>;
  isJtiRevoked(jti: string): Promise<boolean>;
  /** JTIs de access tokens emitidos dentro de una familia de refresh. */
  noteAccessJti(familyId: string, jti: string): Promise<void>;
}

export const sha256 = (s: string): string =>
  createHash("sha256").update(s).digest("hex");

export const randomToken = (bytes = 32): string =>
  randomBytes(bytes).toString("base64url");

export class InMemoryOAuthStore implements OAuthStore {
  private clients = new Map<string, RegisteredClient>();
  private pending = new Map<string, PendingAuthorization>();
  private consents = new Map<string, ConsentSession>();
  private codes = new Map<string, AuthorizationCode>();
  private refresh = new Map<string, RefreshTokenRecord>();
  private revokedJtis = new Set<string>();
  private familyJtis = new Map<string, Set<string>>();

  async registerClient(c: RegisterClientInput): Promise<RegisteredClient> {
    const client: RegisteredClient = {
      ...c,
      clientId: c.clientId ?? `cfsif_${randomUUID().replace(/-/g, "")}`,
      createdAt: Date.now(),
    };
    this.clients.set(client.clientId, client);
    return client;
  }
  async getClient(clientId: string) {
    return this.clients.get(clientId);
  }
  async deleteClient(clientId: string) {
    return this.clients.delete(clientId);
  }
  async putPending(p: PendingAuthorization) {
    this.pending.set(p.id, p);
  }
  async takePending(id: string) {
    const p = this.pending.get(id);
    if (p) this.pending.delete(id);
    if (p && p.expiresAt <= Date.now()) return undefined;
    return p;
  }
  async putConsentSession(s: ConsentSession) {
    this.consents.set(s.id, s);
  }
  async takeConsentSession(id: string) {
    const s = this.consents.get(id);
    if (s) this.consents.delete(id);
    if (s && s.expiresAt <= Date.now()) return undefined;
    return s;
  }
  async putCode(c: AuthorizationCode) {
    this.codes.set(c.code, c);
  }
  async takeCode(code: string) {
    const c = this.codes.get(code);
    if (c) this.codes.delete(code);
    if (!c || c.used || c.expiresAt <= Date.now()) return undefined;
    return c;
  }
  async putRefresh(r: RefreshTokenRecord) {
    this.refresh.set(r.tokenHash, r);
  }
  async getRefreshByHash(hash: string) {
    return this.refresh.get(hash);
  }
  async markRefreshUsed(hash: string) {
    const r = this.refresh.get(hash);
    if (r) r.used = true;
  }
  async revokeFamily(familyId: string) {
    for (const r of this.refresh.values()) {
      if (r.familyId === familyId) r.revoked = true;
    }
    const jtis = this.familyJtis.get(familyId);
    if (jtis) for (const jti of jtis) this.revokedJtis.add(jti);
  }
  async revokeJti(jti: string) {
    this.revokedJtis.add(jti);
  }
  async isJtiRevoked(jti: string) {
    return this.revokedJtis.has(jti);
  }
  async noteAccessJti(familyId: string, jti: string) {
    let set = this.familyJtis.get(familyId);
    if (!set) {
      set = new Set();
      this.familyJtis.set(familyId, set);
    }
    set.add(jti);
  }
}
