import { KvOAuthStore, type KvNamespaceLike } from "./kv-store.js";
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
 * Almacén OAuth 2.1 compartido de producción: un Durable Object global.
 *
 * POR QUÉ NO KV (decisión documentada en deploy/RUNBOOK.md): el token de
 * Cloudflare de la casa («Bodhify Workers Deploy», 5 permisos) no incluye
 * el grupo «Workers KV Storage» — crear o listar namespaces KV responde
 * Authentication error [code: 10000], y D1 exige su propio permiso igual
 * de ausente. Los Durable Objects, en cambio, se crean como parte del
 * propio Worker con el permiso Workers Scripts: Edit que el token SÍ
 * tiene. Si un día el token gana el permiso de KV, el binding MCP_KV ya
 * tiene su implementación lista (kv-store.ts) y worker.ts la prefiere.
 *
 * ARQUITECTURA: una sola instancia global del DO (`idFromName("global")`)
 * actúa como el almacén: un solo hilo, consistencia fuerte, y las
 * operaciones take* (leer + borrar) son atómicas de verdad — mejores
 * garantías que KV, que es eventualmente consistente entre regiones.
 * Dentro del DO corre el MISMO KvOAuthStore, sobre un adaptador que
 * presenta `ctx.storage` del DO con la forma de KvNamespaceLike (el TTL
 * se emula con una envoltura {value, exp} porque el storage del DO no
 * expira claves solo). El cliente (DoOAuthStore) habla con el DO por un
 * protocolo fetch interno {op, args} → {result}; la interfaz OAuthStore
 * pública no cambia para nadie más.
 *
 * El volumen de esta fase (un tenant, flujo OAuth humano) es trivial para
 * un solo DO; si el MCP crece a muchos tenants, el paso natural es
 * fragmentar por tenant (idFromName(tenantId)) sin tocar la interfaz.
 */

/** Subconjuntos estructurales (sin depender de @cloudflare/workers-types). */
export interface DurableObjectStubLike {
  fetch(
    input: string,
    init?: { method?: string; body?: string },
  ): Promise<{ json(): Promise<unknown> }>;
}

export interface DurableObjectNamespaceLike {
  idFromName(name: string): unknown;
  get(id: unknown): DurableObjectStubLike;
}

interface DurableObjectStorageLike {
  get<T = unknown>(key: string): Promise<T | undefined>;
  put(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<boolean>;
}

interface DurableObjectStateLike {
  storage: DurableObjectStorageLike;
}

const GLOBAL_INSTANCE = "oauth-global";

type StoreOp =
  | "registerClient"
  | "getClient"
  | "deleteClient"
  | "putPending"
  | "takePending"
  | "putConsentSession"
  | "takeConsentSession"
  | "putCode"
  | "takeCode"
  | "putRefresh"
  | "getRefreshByHash"
  | "markRefreshUsed"
  | "revokeFamily"
  | "revokeJti"
  | "isJtiRevoked"
  | "noteAccessJti";

/** ctx.storage del DO con la forma de KvNamespaceLike (TTL por envoltura). */
function storageAsKv(storage: DurableObjectStorageLike): KvNamespaceLike {
  interface Envelope {
    value: string;
    exp: number | null;
  }
  return {
    async get(key: string): Promise<string | null> {
      const env = await storage.get<Envelope>(key);
      if (!env) return null;
      if (env.exp !== null && env.exp <= Date.now()) {
        await storage.delete(key);
        return null;
      }
      return env.value;
    },
    async put(
      key: string,
      value: string,
      options?: { expirationTtl?: number },
    ): Promise<void> {
      const env: Envelope = {
        value,
        exp: options?.expirationTtl
          ? Date.now() + options.expirationTtl * 1000
          : null,
      };
      await storage.put(key, env);
    },
    async delete(key: string): Promise<void> {
      await storage.delete(key);
    },
  };
}

/**
 * El Durable Object en sí. wrangler lo enlaza por el nombre de la clase
 * (binding OAUTH_DO, migración new_sqlite_classes — ver wrangler.toml) y
 * worker.ts lo re-exporta desde el módulo principal.
 */
export class OAuthStoreDO {
  private readonly store: KvOAuthStore;

  constructor(ctx: DurableObjectStateLike) {
    this.store = new KvOAuthStore(storageAsKv(ctx.storage));
  }

  async fetch(request: Request): Promise<Response> {
    try {
      const { op, args } = (await request.json()) as {
        op: StoreOp;
        args: unknown[];
      };
      const s = this.store;
      let result: unknown;
      switch (op) {
        case "registerClient":
          result = await s.registerClient(args[0] as RegisterClientInput);
          break;
        case "getClient":
          result = await s.getClient(args[0] as string);
          break;
        case "deleteClient":
          result = await s.deleteClient(args[0] as string);
          break;
        case "putPending":
          await s.putPending(args[0] as PendingAuthorization);
          break;
        case "takePending":
          result = await s.takePending(args[0] as string);
          break;
        case "putConsentSession":
          await s.putConsentSession(args[0] as ConsentSession);
          break;
        case "takeConsentSession":
          result = await s.takeConsentSession(args[0] as string);
          break;
        case "putCode":
          await s.putCode(args[0] as AuthorizationCode);
          break;
        case "takeCode":
          result = await s.takeCode(args[0] as string);
          break;
        case "putRefresh":
          await s.putRefresh(args[0] as RefreshTokenRecord);
          break;
        case "getRefreshByHash":
          result = await s.getRefreshByHash(args[0] as string);
          break;
        case "markRefreshUsed":
          await s.markRefreshUsed(args[0] as string);
          break;
        case "revokeFamily":
          await s.revokeFamily(args[0] as string);
          break;
        case "revokeJti":
          await s.revokeJti(args[0] as string);
          break;
        case "isJtiRevoked":
          result = await s.isJtiRevoked(args[0] as string);
          break;
        case "noteAccessJti":
          await s.noteAccessJti(args[0] as string, args[1] as string);
          break;
        default:
          return Response.json(
            { error: `op desconocida: ${String(op)}` },
            { status: 400 },
          );
      }
      return Response.json({ result: result ?? null });
    } catch (err) {
      console.error("OAuthStoreDO: error atendiendo op:", err);
      return Response.json({ error: "store_error" }, { status: 500 });
    }
  }
}

/** Cliente OAuthStore que delega cada operación en el Durable Object global. */
export class DoOAuthStore implements OAuthStore {
  constructor(private readonly namespace: DurableObjectNamespaceLike) {}

  private async call<T>(op: StoreOp, ...args: unknown[]): Promise<T> {
    const stub = this.namespace.get(this.namespace.idFromName(GLOBAL_INSTANCE));
    const res = await stub.fetch("https://oauth-store.internal/op", {
      method: "POST",
      body: JSON.stringify({ op, args }),
    });
    const payload = (await res.json()) as { result?: unknown; error?: string };
    if (payload.error) {
      throw new Error(`OAuthStoreDO ${op}: ${payload.error}`);
    }
    return payload.result as T;
  }

  async registerClient(c: RegisterClientInput) {
    return this.call<RegisteredClient>("registerClient", c);
  }
  async getClient(clientId: string) {
    return (
      (await this.call<RegisteredClient | null>("getClient", clientId)) ??
      undefined
    );
  }
  async deleteClient(clientId: string) {
    return this.call<boolean>("deleteClient", clientId);
  }
  async putPending(p: PendingAuthorization) {
    await this.call<null>("putPending", p);
  }
  async takePending(id: string) {
    return (
      (await this.call<PendingAuthorization | null>("takePending", id)) ??
      undefined
    );
  }
  async putConsentSession(s: ConsentSession) {
    await this.call<null>("putConsentSession", s);
  }
  async takeConsentSession(id: string) {
    return (
      (await this.call<ConsentSession | null>("takeConsentSession", id)) ??
      undefined
    );
  }
  async putCode(c: AuthorizationCode) {
    await this.call<null>("putCode", c);
  }
  async takeCode(code: string) {
    return (
      (await this.call<AuthorizationCode | null>("takeCode", code)) ?? undefined
    );
  }
  async putRefresh(r: RefreshTokenRecord) {
    await this.call<null>("putRefresh", r);
  }
  async getRefreshByHash(hash: string) {
    return (
      (await this.call<RefreshTokenRecord | null>(
        "getRefreshByHash",
        hash,
      )) ?? undefined
    );
  }
  async markRefreshUsed(hash: string) {
    await this.call<null>("markRefreshUsed", hash);
  }
  async revokeFamily(familyId: string) {
    await this.call<null>("revokeFamily", familyId);
  }
  async revokeJti(jti: string) {
    await this.call<null>("revokeJti", jti);
  }
  async isJtiRevoked(jti: string) {
    return this.call<boolean>("isJtiRevoked", jti);
  }
  async noteAccessJti(familyId: string, jti: string) {
    await this.call<null>("noteAccessJti", familyId, jti);
  }
}
