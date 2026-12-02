import {
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  sign as cryptoSign,
  verify as cryptoVerify,
  type KeyObject,
} from "node:crypto";

/**
 * JWT RS256 — la lógica de emisión/verificación es UNA SOLA; lo que cambia
 * por plataforma es la primitiva criptográfica (firmar/verificar bytes):
 *
 * - Node (servidor actual): `node:crypto` con KeyObject, vía
 *   `loadSigningKeys()`.
 * - Cloudflare Workers (src/worker.ts): WebCrypto (`crypto.subtle`), vía
 *   `loadSigningKeysWeb()`. El JWK privado se importa desde el secreto de
 *   entorno; no hay KeyObject ni sistema de archivos.
 *
 * En ambos casos la clave de firma se carga de las variables
 * OAUTH_JWK_PRIVATE / OAUTH_JWK_PUBLIC (JWK en JSON). Si no están
 * (desarrollo local), se genera un par EFÍMERO al arrancar: los tokens
 * dejan de ser válidos al reiniciar, que es exactamente el comportamiento
 * seguro para un entorno de pruebas. En producción las claves viven como
 * secretos del hosting, jamás en el repo.
 */

export interface SigningKeys {
  publicJwk: Record<string, unknown>;
  kid: string;
  ephemeral: boolean;
  /** Firma RSASSA-PKCS1-v1_5 con SHA-256 los bytes dados. */
  sign(data: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>>;
  /** Verifica una firma RSASSA-PKCS1-v1_5 con SHA-256. */
  verify(
    data: Uint8Array<ArrayBuffer>,
    signature: Uint8Array<ArrayBuffer>,
  ): Promise<boolean>;
}

const KID = "cfsif-mcp-2026-01";

type JwkConfig = {
  signingJwkPrivate?: Record<string, unknown>;
  signingJwkPublic?: Record<string, unknown>;
};

function nodeBackedKeys(
  privateKey: KeyObject,
  publicKey: KeyObject,
  publicJwk: Record<string, unknown>,
  ephemeral: boolean,
): SigningKeys {
  return {
    publicJwk,
    kid: KID,
    ephemeral,
    sign: async (data) =>
      new Uint8Array(cryptoSign("RSA-SHA256", data, privateKey)),
    verify: async (data, signature) =>
      cryptoVerify("RSA-SHA256", data, publicKey, signature),
  };
}

/** Carga de claves para el runtime de Node (KeyObject de node:crypto). */
export function loadSigningKeys(config: JwkConfig): SigningKeys {
  if (config.signingJwkPrivate && config.signingJwkPublic) {
    const privateKey = createPrivateKey({
      key: config.signingJwkPrivate as never,
      format: "jwk",
    });
    const publicKey = createPublicKey({
      key: config.signingJwkPublic as never,
      format: "jwk",
    });
    return nodeBackedKeys(
      privateKey,
      publicKey,
      { ...config.signingJwkPublic, kid: KID, alg: "RS256", use: "sig" },
      false,
    );
  }
  const { privateKey, publicKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
  });
  const jwk = publicKey.export({ format: "jwk" }) as Record<string, unknown>;
  return nodeBackedKeys(
    privateKey,
    publicKey,
    { ...jwk, kid: KID, alg: "RS256", use: "sig" },
    true,
  );
}

const RSA_ALG = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" } as const;

function webBackedKeys(
  privateKey: CryptoKey,
  publicKey: CryptoKey,
  publicJwk: Record<string, unknown>,
  ephemeral: boolean,
): SigningKeys {
  const subtle = globalThis.crypto.subtle;
  return {
    publicJwk,
    kid: KID,
    ephemeral,
    sign: async (data) =>
      new Uint8Array(await subtle.sign("RSASSA-PKCS1-v1_5", privateKey, data)),
    verify: async (data, signature) =>
      subtle.verify("RSASSA-PKCS1-v1_5", publicKey, signature, data),
  };
}

/**
 * Carga de claves para runtimes WebCrypto (Cloudflare Workers): importa el
 * par JWK desde los secretos de entorno con `crypto.subtle.importKey`. Sin
 * JWK configurado genera un par efímero, igual que en Node.
 */
export async function loadSigningKeysWeb(
  config: JwkConfig,
): Promise<SigningKeys> {
  const subtle = globalThis.crypto.subtle;
  if (config.signingJwkPrivate && config.signingJwkPublic) {
    const privateKey = await subtle.importKey(
      "jwk",
      config.signingJwkPrivate as JsonWebKey,
      RSA_ALG,
      false,
      ["sign"],
    );
    const publicKey = await subtle.importKey(
      "jwk",
      config.signingJwkPublic as JsonWebKey,
      RSA_ALG,
      false,
      ["verify"],
    );
    return webBackedKeys(
      privateKey,
      publicKey,
      { ...config.signingJwkPublic, kid: KID, alg: "RS256", use: "sig" },
      false,
    );
  }
  const pair = await subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  );
  const jwk = (await subtle.exportKey("jwk", pair.publicKey)) as Record<
    string,
    unknown
  >;
  return webBackedKeys(
    pair.privateKey,
    pair.publicKey,
    { ...jwk, kid: KID, alg: "RS256", use: "sig" },
    true,
  );
}

const b64url = (input: Uint8Array | string): string =>
  (typeof input === "string"
    ? Buffer.from(input, "utf8")
    : Buffer.from(input)
  ).toString("base64url");

const utf8 = (s: string): Uint8Array<ArrayBuffer> =>
  new TextEncoder().encode(s);

export async function signJwt(
  keys: SigningKeys,
  claims: Record<string, unknown>,
): Promise<string> {
  const header = { alg: "RS256", typ: "at+jwt", kid: keys.kid };
  const encodedHeader = b64url(JSON.stringify(header));
  const encodedPayload = b64url(JSON.stringify(claims));
  const signingInput = `${encodedHeader}.${encodedPayload}`;
  const signature = await keys.sign(utf8(signingInput));
  return `${signingInput}.${b64url(signature)}`;
}

export interface VerifiedJwt {
  claims: Record<string, unknown>;
}

export class JwtError extends Error {}

/**
 * Verifica firma, emisor, audiencia y expiración. Cualquier desviación es
 * un JwtError: el llamador responde 401 sin distinguir el motivo (no se le
 * regala información al atacante).
 */
export async function verifyJwt(
  token: string,
  keys: SigningKeys,
  expected: { issuer: string; audience: string },
): Promise<VerifiedJwt> {
  const parts = token.split(".");
  if (parts.length !== 3) throw new JwtError("formato no JWT");
  const [encodedHeader, encodedPayload, encodedSignature] = parts;

  let header: Record<string, unknown>;
  let claims: Record<string, unknown>;
  try {
    header = JSON.parse(Buffer.from(encodedHeader, "base64url").toString("utf8"));
    claims = JSON.parse(Buffer.from(encodedPayload, "base64url").toString("utf8"));
  } catch {
    throw new JwtError("JWT ilegible");
  }
  if (header.alg !== "RS256") throw new JwtError("alg no permitido");
  if (header.kid !== keys.kid) throw new JwtError("kid desconocido");

  const ok = await keys.verify(
    utf8(`${encodedHeader}.${encodedPayload}`),
    new Uint8Array(Buffer.from(encodedSignature, "base64url")),
  );
  if (!ok) throw new JwtError("firma inválida");

  const now = Math.floor(Date.now() / 1000);
  if (claims.iss !== expected.issuer) throw new JwtError("emisor incorrecto");
  const aud = claims.aud;
  const audOk = Array.isArray(aud)
    ? aud.includes(expected.audience)
    : aud === expected.audience;
  if (!audOk) throw new JwtError("audiencia incorrecta");
  if (typeof claims.exp !== "number" || claims.exp <= now)
    throw new JwtError("token expirado");
  if (typeof claims.nbf === "number" && claims.nbf > now)
    throw new JwtError("token aún no válido");
  return { claims };
}

/** ¿Tiene pinta de JWT? (tres segmentos base64url) */
export function looksLikeJwt(token: string): boolean {
  return /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token);
}
