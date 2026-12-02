/**
 * Prueba unitaria del verificador JWT (pata de T6 que exige firma VÁLIDA:
 * expirado, audiencia incorrecta, emisor incorrecto, payload manipulado).
 * Se ejecuta con:  npx tsx scripts/test-jwt.ts
 */
import { loadSigningKeys, signJwt, verifyJwt } from "../src/oauth/jwt.js";

const keys = loadSigningKeys({});
const ISS = "http://localhost:3210";
const AUD = "http://localhost:3210/mcp";
const now = Math.floor(Date.now() / 1000);

const base = {
  iss: ISS,
  sub: "user-cfsif-owner",
  aud: AUD,
  iat: now,
  exp: now + 600,
  jti: "test-jti-1",
  scope: "operation:read factory:read",
  "cfsif:tenant": "cfsif",
  "cfsif:location": "UXymvK0RPNvxAukFreXr",
  "cfsif:role": "owner",
};

let failures = 0;
async function check(name: string, fn: () => Promise<unknown>, shouldPass: boolean) {
  let passed = true;
  try {
    await fn();
  } catch {
    passed = false;
  }
  const ok = passed === shouldPass;
  if (!ok) failures++;
  console.log(`${ok ? "✅" : "❌"} ${name} → ${passed ? "aceptado" : "rechazado"} (esperado: ${shouldPass ? "aceptado" : "rechazado"})`);
}

await check("token válido", async () => verifyJwt(await signJwt(keys, base), keys, { issuer: ISS, audience: AUD }), true);
await check("expirado (firma válida)", async () => verifyJwt(await signJwt(keys, { ...base, exp: now - 10 }), keys, { issuer: ISS, audience: AUD }), false);
await check("audiencia incorrecta (firma válida)", async () => verifyJwt(await signJwt(keys, { ...base, aud: "https://otro-recurso.example/mcp" }), keys, { issuer: ISS, audience: AUD }), false);
await check("emisor incorrecto (firma válida)", async () => verifyJwt(await signJwt(keys, { ...base, iss: "https://evil.example" }), keys, { issuer: ISS, audience: AUD }), false);

// Payload manipulado: se cambia el tenant SIN refirmar.
const valid = await signJwt(keys, base);
const [h, , s] = valid.split(".");
const forgedPayload = Buffer.from(
  JSON.stringify({ ...base, "cfsif:tenant": "cliente-demo" }),
).toString("base64url");
await check("payload manipulado (tenant cambiado sin refirmar)", async () => verifyJwt(`${h}.${forgedPayload}.${s}`, keys, { issuer: ISS, audience: AUD }), false);

// Clave ajena: otro par generado; la firma no puede verificar.
const otherKeys = loadSigningKeys({});
await check("firmado con otra clave", async () => verifyJwt(await signJwt(otherKeys, base), keys, { issuer: ISS, audience: AUD }), false);

console.log(failures === 0 ? "\nRESULTADO: 6/6 ✅" : `\nRESULTADO: ${failures} FALLOS ❌`);
process.exit(failures === 0 ? 0 : 1);
