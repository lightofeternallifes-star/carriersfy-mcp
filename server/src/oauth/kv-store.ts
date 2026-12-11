import { randomUUID } from "node:crypto";
import type {
  AuthorizationCode,
  ConsentSession,
  OAuthStore,
  PendingAuthorization,
  RefreshTokenRecord,
  RegisterClientInput,
  RegisteredClient,
} from "./store.js";

/**
 * Almacén OAuth 2.1 respaldado por Cloudflare KV (binding MCP_KV) — el
 * almacén COMPARTIDO de producción en Workers.
 *
 * Por qué existe: los almacenes en memoria viven por isolate; el flujo
 * DCR → authorize → login → consent → token son 5+ peticiones HTTP que
 * pueden caer en isolates distintos, y con memoria el cliente registrado
 * (o la autorización pendiente, o la sesión de consentimiento) podía no
 * encontrarse en la siguiente petición. KV es el mismo almacén para todos
 * los isolates y todas las regiones.
 *
 * Mapa de claves (valores JSON salvo nota):
 *   client:{clientId}          RegisteredClient (sin TTL: el registro vive)
 *   pending:{id}               PendingAuthorization (TTL = su expiración, 10 min)
 *   consent:{id}               ConsentSession (TTL = su expiración, 10 min)
 *   code:{code}                AuthorizationCode (TTL = su expiración, 5 min)
 *   refresh:{tokenHash}        RefreshTokenRecord (TTL = su expiración, 30 días)
 *   family-refresh:{familyId}  string[] de tokenHash de la familia
 *   family-jtis:{familyId}     string[] de jti de access tokens de la familia
 *   revoked-jti:{jti}          "1" (TTL 24 h: sobra para access tokens de ≤1 h)
 *
 * Notas de adaptación a KV (la interfaz no cambió):
 *  - revokeFamily no puede recorrer "todos los refresh" como el Map en
 *    memoria: la familia lleva dos índices propios (family-refresh y
 *    family-jtis) que putRefresh/noteAccessJti mantienen al escribir.
 *  - take* = get + delete + validación, igual que en memoria. KV no ofrece
 *    compare-and-swap: dos peticiones simultáneas con el mismo código
 *    podrían leerlo antes del delete (en memoria por isolate pasaba igual
 *    entre isolates). El código además expira en 5 minutos y el PKCE ata
 *    su canje al cliente que lo pidió; riesgo aceptado en esta fase.
 *  - KV es eventualmente consistente entre regiones (la escritura se lee
 *    al momento en la región que escribe; la propagación global tarda
 *    segundos). El flujo de un mismo usuario sale de una misma región en
 *    la práctica; verificado con 3 corridas completas contra producción.
 */

/** Subconjunto estructural de KVNamespace (sin depender de @cloudflare/workers-types). */
export interface KvNamespaceLike {
  get(key: string): Promise<string | null>;
  put(
    key: string,
    value: string,
    options?: { expirationTtl?: number },
  ): Promise<void>;
  delete(key: string): Promise<void>;
}

/** KV exige expirationTtl ≥ 60 s; lo que ya expiró ni se escribe. */
function ttlUntil(expiresAt: number): number | undefined {
  const seconds = Math.ceil((expiresAt - Date.now()) / 1000);
  if (seconds <= 0) return undefined;
  return Math.max(60, seconds);
}

export class KvOAuthStore implements OAuthStore {
  constructor(private readonly kv: KvNamespaceLike) {}

  private async readJson<T>(key: string): Promise<T | undefined> {
    const raw = await this.kv.get(key);
    if (!raw) return undefined;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return undefined;
    }
  }

  private async writeJson(
    key: string,
    value: unknown,
    expiresAt?: number,
  ): Promise<void> {
    const options =
      expiresAt !== undefined ? { expirationTtl: ttlUntil(expiresAt) } : undefined;
    await this.kv.put(key, JSON.stringify(value), options);
  }

  async registerClient(c: RegisterClientInput): Promise<RegisteredClient> {
    const client: RegisteredClient = {
      ...c,
      clientId: c.clientId ?? `cfsif_${randomUUID().replace(/-/g, "")}`,
      createdAt: Date.now(),
    };
    await this.writeJson(`client:${client.clientId}`, client);
    return client;
  }

  async getClient(clientId: string) {
    return this.readJson<RegisteredClient>(`client:${clientId}`);
  }

  async deleteClient(clientId: string) {
    const key = `client:${clientId}`;
    const existed = (await this.kv.get(key)) !== null;
    if (existed) await this.kv.delete(key);
    return existed;
  }

  async putPending(p: PendingAuthorization) {
    await this.writeJson(`pending:${p.id}`, p, p.expiresAt);
  }

  async takePending(id: string) {
    const key = `pending:${id}`;
    const p = await this.readJson<PendingAuthorization>(key);
    if (p) await this.kv.delete(key);
    if (p && p.expiresAt <= Date.now()) return undefined;
    return p;
  }

  async putConsentSession(s: ConsentSession) {
    await this.writeJson(`consent:${s.id}`, s, s.expiresAt);
  }

  async takeConsentSession(id: string) {
    const key = `consent:${id}`;
    const s = await this.readJson<ConsentSession>(key);
    if (s) await this.kv.delete(key);
    if (s && s.expiresAt <= Date.now()) return undefined;
    return s;
  }

  async putCode(c: AuthorizationCode) {
    await this.writeJson(`code:${c.code}`, c, c.expiresAt);
  }

  async takeCode(code: string) {
    const key = `code:${code}`;
    const c = await this.readJson<AuthorizationCode>(key);
    if (c) await this.kv.delete(key);
    if (!c || c.used || c.expiresAt <= Date.now()) return undefined;
    return c;
  }

  async putRefresh(r: RefreshTokenRecord) {
    await this.writeJson(`refresh:${r.tokenHash}`, r, r.expiresAt);
    const indexKey = `family-refresh:${r.familyId}`;
    const hashes = (await this.readJson<string[]>(indexKey)) ?? [];
    if (!hashes.includes(r.tokenHash)) {
      hashes.push(r.tokenHash);
      // El índice vive lo que vive el refresh más largo de la familia.
      await this.writeJson(indexKey, hashes, r.expiresAt);
    }
  }

  async getRefreshByHash(hash: string) {
    return this.readJson<RefreshTokenRecord>(`refresh:${hash}`);
  }

  async markRefreshUsed(hash: string) {
    const r = await this.getRefreshByHash(hash);
    if (r) {
      r.used = true;
      await this.writeJson(`refresh:${hash}`, r, r.expiresAt);
    }
  }

  async revokeFamily(familyId: string) {
    const hashes =
      (await this.readJson<string[]>(`family-refresh:${familyId}`)) ?? [];
    for (const hash of hashes) {
      const r = await this.getRefreshByHash(hash);
      if (r && !r.revoked) {
        r.revoked = true;
        await this.writeJson(`refresh:${hash}`, r, r.expiresAt);
      }
    }
    const jtis =
      (await this.readJson<string[]>(`family-jtis:${familyId}`)) ?? [];
    for (const jti of jtis) await this.revokeJti(jti);
  }

  async revokeJti(jti: string) {
    await this.kv.put(`revoked-jti:${jti}`, "1", { expirationTtl: 24 * 3600 });
  }

  async isJtiRevoked(jti: string) {
    return (await this.kv.get(`revoked-jti:${jti}`)) !== null;
  }

  async noteAccessJti(familyId: string, jti: string) {
    const indexKey = `family-jtis:${familyId}`;
    const jtis = (await this.readJson<string[]>(indexKey)) ?? [];
    if (!jtis.includes(jti)) {
      jtis.push(jti);
      // 48 h: cubre la vida del access token (≤1 h) y su ventana de revocación.
      await this.kv.put(indexKey, JSON.stringify(jtis), {
        expirationTtl: 48 * 3600,
      });
    }
  }
}
