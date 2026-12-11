/**
 * Pruebas de aislamiento T5–T8 del MCP de Carriersfy (DISENO.md §5.2).
 *
 * Levanta DOS instancias del servidor con configuración de prueba (claves
 * efímeras, usuarios/identidades ficticios, SIN token de HighLevel: los
 * datos del CRM salen del proveedor de ejemplo y la suite lo verifica):
 *   - principal en :3210 (TTL de access token normal)
 *   - expiración en :3211 (TTL = 2 s, para la pata de token expirado)
 *
 * Uso:  node scripts/isolation-tests.mjs            → contra Node (src/index.ts)
 *       MCP_TARGET=worker node scripts/isolation-tests.mjs
 *                                                   → contra el Worker de
 *                                                     Cloudflare (wrangler dev)
 * En modo Worker no hay sistema de archivos: las filas de auditoría de T8
 * se recuperan del stdout de wrangler dev (console.log del Worker).
 * Sale con código 0 solo si TODO pasa.
 */
import { spawn } from "node:child_process";
import { createHash, generateKeyPairSync, randomBytes } from "node:crypto";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SERVER_DIR = dirname(dirname(fileURLToPath(import.meta.url)));
const AUDIT_FILE = join(tmpdir(), `cfsif-mcp-audit-${process.pid}.jsonl`);

const IDENTITIES = {
  "user-cfsif-owner": {
    displayName: "Operador CFSIF (prueba)",
    role: "owner",
    locations: [
      { locationId: "UXymvK0RPNvxAukFreXr", tenantId: "cfsif", businessName: "Carriersfy SI Factory" },
    ],
  },
  "user-demo-owner": {
    displayName: "Dueño Demo (prueba)",
    role: "owner",
    locations: [
      { locationId: "DEMO-LOCATION-000", tenantId: "cliente-demo", businessName: "Negocio Demo LLC" },
    ],
  },
  // Tercer tenant: cliente REAL registrado pero SIN token de HighLevel
  // (piloto pendiente de pegar su secreto) — la sección T9 verifica que
  // responde sin datos y que el aislamiento cruzado se mantiene.
  "user-bs-owner": {
    displayName: "Dueño Brazil Signs (prueba)",
    role: "owner",
    locations: [
      { locationId: "AKvq7W5VLWwZ6AKIcQcM", tenantId: "brazil-signs", businessName: "Brazil Signs" },
    ],
  },
};
// Token de administración del registro de clientes (DCR cerrado, decisión
// de Juan 2026-12-08): las pruebas configuran el servidor CON este secreto
// y lo presentan como Bearer al registrar sus clientes — igual que la casa
// en producción. Sin presentarlo, /oauth/register responde 401 (y sin el
// secreto configurado respondería 404: el endpoint no existe al público).
const ADMIN_TOKEN = "admin-token-de-prueba-aislamiento";
const ADMIN_HEADERS = { Authorization: `Bearer ${ADMIN_TOKEN}` };

const USERS = {
  "op-a": { password: "pw-a-de-prueba", identityId: "user-cfsif-owner" },
  "op-b": { password: "pw-b-de-prueba", identityId: "user-demo-owner" },
  "op-c": { password: "pw-c-de-prueba", identityId: "user-bs-owner" },
};

function serverEnv(port, ttlSeconds) {
  return {
    ...process.env,
    PORT: String(port),
    PUBLIC_BASE_URL: `http://localhost:${port}`,
    OAUTH_ACCESS_TOKEN_TTL_SECONDS: String(ttlSeconds),
    OAUTH_IDENTITIES: JSON.stringify(IDENTITIES),
    OAUTH_DEV_USERS: JSON.stringify(USERS),
    OAUTH_REGISTRATION_ADMIN_TOKEN: ADMIN_TOKEN,
    MCP_TENANT_LOCATIONS: JSON.stringify({ cfsif: "UXymvK0RPNvxAukFreXr", "cliente-demo": "DEMO-LOCATION-000", "brazil-signs": "AKvq7W5VLWwZ6AKIcQcM" }),
    MCP_AUDIT_LOG_FILE: AUDIT_FILE,
    MCP_DEV_TOKENS: "", // la vía heredada queda APAGADA en estas pruebas
    GHL_TENANT_ZERO_ACCESS_TOKEN: "",
    GHL_BS_ACCESS_TOKEN: "", // el piloto entra SIN token a propósito (T9)
  };
}

const results = [];
function check(id, name, ok, detail = "") {
  results.push({ id, name, ok, detail });
  console.log(`${ok ? "✅" : "❌"} ${id} ${name}${detail ? ` — ${detail}` : ""}`);
}

async function waitHealth(port, tries = 60) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(`http://localhost:${port}/health`);
      if (r.ok) return true;
    } catch { /* aún no */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

const WORKER = process.env.MCP_TARGET === "worker";
const workerStdout = [];

function startServer(port, ttlSeconds) {
  if (WORKER) {
    const vars = [
      `PUBLIC_BASE_URL:http://localhost:${port}`,
      `OAUTH_ACCESS_TOKEN_TTL_SECONDS:${ttlSeconds}`,
      `OAUTH_IDENTITIES:${JSON.stringify(IDENTITIES)}`,
      `OAUTH_DEV_USERS:${JSON.stringify(USERS)}`,
      `OAUTH_REGISTRATION_ADMIN_TOKEN:${ADMIN_TOKEN}`,
      `MCP_TENANT_LOCATIONS:${JSON.stringify({ cfsif: "UXymvK0RPNvxAukFreXr", "cliente-demo": "DEMO-LOCATION-000", "brazil-signs": "AKvq7W5VLWwZ6AKIcQcM" })}`,
    ];
    const child = spawn(
      "npx",
      [
        "wrangler", "dev", "--port", String(port),
        // Estado local propio por instancia: dos workerd compartiendo el
        // .wrangler/state del proyecto se bloquean (SQLITE_BUSY al arrancar).
        "--persist-to", join(tmpdir(), `cfsif-wrangler-state-${port}`),
        // Puerto de inspector propio: el 9229 por defecto también choca.
        "--inspector-port", String(port + 6100),
        ...vars.flatMap((v) => ["--var", v]),
      ],
      {
        cwd: SERVER_DIR,
        env: { ...process.env, WRANGLER_SEND_METRICS: "false" },
        stdio: ["ignore", "pipe", "pipe"],
        detached: true, // grupo propio: al matar, muere también workerd
      },
    );
    child.stdout.on("data", (d) => workerStdout.push(d.toString()));
    child.stderr.on("data", (d) => process.stderr.write(`[wrk${port}] ${d}`));
    return child;
  }
  const child = spawn("npx", ["tsx", "src/index.ts"], {
    cwd: SERVER_DIR,
    env: serverEnv(port, ttlSeconds),
    stdio: ["ignore", "pipe", "pipe"],
    detached: true, // grupo propio: al matar, muere también el nieto (tsx → node)
  });
  child.stderr.on("data", (d) => process.stderr.write(`[srv${port}] ${d}`));
  return child;
}

function stopServer(child) {
  try {
    process.kill(-child.pid, "SIGKILL");
  } catch {
    try { child.kill("SIGKILL"); } catch { /* ya murió */ }
  }
}

// ── Cliente OAuth de prueba (flujo completo con PKCE) ──────────────────────
const b64url = (buf) => Buffer.from(buf).toString("base64url");

async function oauthFlow(base, { username, password, locationId, scope }) {
  const redirectUri = "http://localhost:9999/callback";
  // 1) Registro dinámico
  const reg = await fetch(`${base}/oauth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...ADMIN_HEADERS },
    body: JSON.stringify({
      client_name: "isolation-test-client",
      redirect_uris: [redirectUri],
      token_endpoint_auth_method: "none",
      ...(scope ? { scope } : {}),
    }),
  });
  if (reg.status !== 201) throw new Error(`DCR falló: ${reg.status}`);
  const { client_id } = await reg.json();

  // 2) Authorize → página de login con pending_id
  const verifier = b64url(randomBytes(32));
  const challenge = b64url(createHash("sha256").update(verifier).digest());
  const authUrl = new URL(`${base}/oauth/authorize`);
  authUrl.searchParams.set("client_id", client_id);
  authUrl.searchParams.set("redirect_uri", redirectUri);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("code_challenge", challenge);
  authUrl.searchParams.set("code_challenge_method", "S256");
  authUrl.searchParams.set("state", "test-state");
  if (scope) authUrl.searchParams.set("scope", scope);
  const loginPage = await (await fetch(authUrl)).text();
  const pendingId = loginPage.match(/name="pending_id" value="([^"]+)"/)?.[1];
  if (!pendingId) throw new Error("authorize no devolvió pending_id");

  // 3) Login → página de consentimiento con consent_id
  const loginRes = await fetch(`${base}/oauth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ pending_id: pendingId, username, password }),
  });
  const consentPage = await loginRes.text();
  const consentId = consentPage.match(/name="consent_id" value="([^"]+)"/)?.[1];
  if (!consentId) throw new Error(`login no devolvió consent_id (HTTP ${loginRes.status})`);

  // 4) Consentimiento → 302 con code
  const consentRes = await fetch(`${base}/oauth/consent`, {
    method: "POST",
    redirect: "manual",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ consent_id: consentId, location_id: locationId, approve: "1" }),
  });
  const location = consentRes.headers.get("location") ?? "";
  const code = new URL(location).searchParams.get("code");
  if (!code) throw new Error(`consent no devolvió code (Location: ${location})`);

  // 5) Token (PKCE)
  const tokenRes = await fetch(`${base}/oauth/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri,
      client_id,
      code_verifier: verifier,
    }),
  });
  if (!tokenRes.ok) throw new Error(`token falló: ${tokenRes.status} ${await tokenRes.text()}`);
  const tokens = await tokenRes.json();
  return { ...tokens, clientId: client_id };
}

/**
 * Como oauthFlow pero devuelve la respuesta CRUDA del consentimiento:
 * sirve para probar que elegir una ubicación AJENA se rechaza (403) y no
 * emite código.
 */
async function oauthConsentAttempt(base, { username, password, locationId }) {
  const redirectUri = "http://localhost:9999/callback";
  const reg = await fetch(`${base}/oauth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...ADMIN_HEADERS },
    body: JSON.stringify({
      client_name: "isolation-test-client",
      redirect_uris: [redirectUri],
      token_endpoint_auth_method: "none",
      scope: "operation:read factory:read",
    }),
  });
  if (reg.status !== 201) throw new Error(`DCR falló: ${reg.status}`);
  const { client_id } = await reg.json();
  const verifier = b64url(randomBytes(32));
  const challenge = b64url(createHash("sha256").update(verifier).digest());
  const authUrl = new URL(`${base}/oauth/authorize`);
  authUrl.searchParams.set("client_id", client_id);
  authUrl.searchParams.set("redirect_uri", redirectUri);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("code_challenge", challenge);
  authUrl.searchParams.set("code_challenge_method", "S256");
  authUrl.searchParams.set("state", "test-state");
  authUrl.searchParams.set("scope", "operation:read factory:read");
  const loginPage = await (await fetch(authUrl)).text();
  const pendingId = loginPage.match(/name="pending_id" value="([^"]+)"/)?.[1];
  if (!pendingId) throw new Error("authorize no devolvió pending_id");
  const loginRes = await fetch(`${base}/oauth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ pending_id: pendingId, username, password }),
  });
  const consentPage = await loginRes.text();
  const consentId = consentPage.match(/name="consent_id" value="([^"]+)"/)?.[1];
  if (!consentId) throw new Error(`login no devolvió consent_id (HTTP ${loginRes.status})`);
  const consentRes = await fetch(`${base}/oauth/consent`, {
    method: "POST",
    redirect: "manual",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ consent_id: consentId, location_id: locationId, approve: "1" }),
  });
  return {
    status: consentRes.status,
    location: consentRes.headers.get("location") ?? "",
    text: await consentRes.text(),
  };
}

// ── Cliente MCP mínimo ──────────────────────────────────────────────────────
async function mcp(base, token, method, params = {}) {
  const res = await fetch(`${base}/mcp`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: Math.floor(Math.random() * 1e9), method, params }),
  });
  const text = await res.text();
  return { status: res.status, text };
}

function parseToolData(text) {
  // La respuesta llega como SSE: data: {json}
  const line = text.split("\n").find((l) => l.startsWith("data: "));
  if (!line) return null;
  const payload = JSON.parse(line.slice(6));
  const content = payload?.result?.content?.[0]?.text;
  return content ? JSON.parse(content) : payload;
}

const ALL_TOOLS = [
  "get_employee_status",
  "get_minutes_usage",
  "list_recent_leads",
  "list_recent_conversations",
  "list_appointments",
  "get_deployment_status",
  "get_activation_checklist",
];
const TOOL_ARGS = {
  get_employee_status: {},
  get_minutes_usage: {},
  list_recent_leads: { limit: 50, days: 90 },
  list_recent_conversations: { limit: 50, onlyWaiting: false },
  list_appointments: { range: "next_30_days" },
  get_deployment_status: {},
  get_activation_checklist: {},
};

function collectStrings(value, into = new Set()) {
  if (typeof value === "string") into.add(value);
  else if (Array.isArray(value)) value.forEach((v) => collectStrings(v, into));
  else if (value && typeof value === "object")
    Object.values(value).forEach((v) => collectStrings(v, into));
  return into;
}

// Contadores para T8: llamadas que llegaron a un handler, por tenant+tool.
const expectedAudit = new Map();
function noteCall(tenant, tool) {
  const k = `${tenant}|${tool}`;
  expectedAudit.set(k, (expectedAudit.get(k) ?? 0) + 1);
}

async function callAllTools(base, token, tenant) {
  const texts = [];
  const datas = [];
  for (const tool of ALL_TOOLS) {
    const r = await mcp(base, token, "tools/call", { name: tool, arguments: TOOL_ARGS[tool] });
    if (r.status !== 200) throw new Error(`tools/call ${tool} → HTTP ${r.status}`);
    const data = parseToolData(r.text);
    if (!data || data.error) throw new Error(`tools/call ${tool} → ${r.text.slice(0, 200)}`);
    texts.push(r.text);
    datas.push(data);
    noteCall(tenant, tool);
  }
  return { texts, datas };
}

/**
 * Barrido tolerante para el tenant piloto sin datos (T9): algunas tools
 * responden error declarado y eso ES lo esperado; no se lanza. Solo las
 * llamadas con resultado ok alimentan el contador de auditoría de T8.
 */
async function callAllToolsTolerant(base, token, tenant) {
  const out = [];
  for (const tool of ALL_TOOLS) {
    const r = await mcp(base, token, "tools/call", { name: tool, arguments: TOOL_ARGS[tool] });
    if (r.status !== 200) throw new Error(`tools/call ${tool} → HTTP ${r.status}`);
    const data = parseToolData(r.text);
    if (data && !data.error) noteCall(tenant, tool);
    out.push({ tool, text: r.text, data });
  }
  return out;
}

async function main() {
  rmSync(AUDIT_FILE, { force: true });
  const srvMain = startServer(3210, 3600);
  const srvExp = startServer(3211, 2);
  const BASE = "http://localhost:3210";
  const BASE_EXP = "http://localhost:3211";
  try {
    const up1 = await waitHealth(3210, WORKER ? 180 : 60);
    const up2 = await waitHealth(3211, WORKER ? 180 : 60);
    if (!up1 || !up2) throw new Error("los servidores de prueba no levantaron");

    // ── DCR cerrado: sin el token de administración NO hay alta ───────────
    // (Postura de producción desde la auditoría del 2026-12-08: el registro
    // público era el eslabón raíz del ataque tipo Salt Labs. La suite, que
    // nació con el DCR abierto, presentaba las altas sin credencial y moría
    // con «DCR falló: 404» cuando el cierre llegó al código; ahora prueba
    // AMBAS caras: rechazo sin token y alta con token.)
    const regAnon = await fetch(`${BASE}/oauth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ client_name: "anonimo", redirect_uris: ["http://localhost:9999/callback"], token_endpoint_auth_method: "none" }),
    });
    const regWrong = await fetch(`${BASE}/oauth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer token-equivocado" },
      body: JSON.stringify({ client_name: "equivocado", redirect_uris: ["http://localhost:9999/callback"], token_endpoint_auth_method: "none" }),
    });
    check("DCR", "el registro SIN token de administración se rechaza (401) y con token erróneo también",
      regAnon.status === 401 && regWrong.status === 401,
      `sin token=${regAnon.status}, token erróneo=${regWrong.status}`);

    // ── Flujos OAuth completos para ambos tenants ──────────────────────────
    const tokA = await oauthFlow(BASE, {
      username: "op-a", password: USERS["op-a"].password,
      locationId: "UXymvK0RPNvxAukFreXr",
      scope: "operation:read factory:read",
    });
    const tokB = await oauthFlow(BASE, {
      username: "op-b", password: USERS["op-b"].password,
      locationId: "DEMO-LOCATION-000",
      scope: "operation:read factory:read",
    });
    check("OAuth", "flujo completo DCR→authorize→login→consent→token (PKCE) para 2 tenants", true);

    const claimsA = JSON.parse(Buffer.from(tokA.access_token.split(".")[1], "base64url").toString());
    check("OAuth", "el claim firmado cfsif:tenant fija el tenant (A=cfsif, B=cliente-demo)",
      claimsA["cfsif:tenant"] === "cfsif" &&
      JSON.parse(Buffer.from(tokB.access_token.split(".")[1], "base64url").toString())["cfsif:tenant"] === "cliente-demo");

    // ═══ T5: barrido cruzado — ninguna cadena del otro tenant ═════════════
    const A = await callAllTools(BASE, tokA.access_token, "cfsif");
    const B = await callAllTools(BASE, tokB.access_token, "cliente-demo");

    const stringsA = new Set();
    A.datas.forEach((d) => collectStrings(d.data, stringsA));
    const stringsB = new Set();
    B.datas.forEach((d) => collectStrings(d.data, stringsB));
    // Marcadores distintivos de B: cadenas de B que NO están en A + su tenant id.
    const markersB = [...stringsB].filter((s) => s.length >= 4 && !stringsA.has(s));
    markersB.push("cliente-demo", "Negocio Demo LLC", "Valentina");
    const markersA = [...stringsA].filter((s) => s.length >= 4 && !stringsB.has(s));
    markersA.push("cfsif", "Sofify");
    const textA = A.texts.join("\n");
    const textB = B.texts.join("\n");
    // Búsqueda como VALOR JSON entrecomillado: evita falsos positivos por
    // subcadena (p. ej. el valor "waiting" dentro de la clave "waitingMinutes").
    const leakB = markersB.filter((m) => textA.includes(JSON.stringify(m)));
    const leakA = markersA.filter((m) => textB.includes(JSON.stringify(m)));
    check("T5", "barrido cruzado: datos de B jamás aparecen con el token de A (y viceversa)",
      leakB.length === 0 && leakA.length === 0,
      leakB.length || leakA.length ? `fugas: ${[...leakB, ...leakA].join(" | ")}` : `${markersB.length} marcadores de B y ${markersA.length} de A verificados`);
    check("T5", "cada envoltura declara su propio tenant",
      A.datas.every((d) => d.tenant === "cfsif") && B.datas.every((d) => d.tenant === "cliente-demo"));

    // ═══ T9: tenant piloto REAL registrado SIN token (brazil-signs) ═══════
    // Registrado en MCP_TENANT_LOCATIONS con su ubicación real, pero su
    // secreto GHL_BS_ACCESS_TOKEN no existe en estas pruebas: debe responder
    // SIN datos (ni de A, ni de B, ni inventados) y con la fuente declarada,
    // y el aislamiento cruzado debe mantenerse en las tres direcciones.
    const tokC = await oauthFlow(BASE, {
      username: "op-c", password: USERS["op-c"].password,
      locationId: "AKvq7W5VLWwZ6AKIcQcM",
      scope: "operation:read factory:read",
    });
    const claimsC = JSON.parse(Buffer.from(tokC.access_token.split(".")[1], "base64url").toString());
    check("T9", "el token del piloto fija SU tenant y SU ubicación en los claims firmados",
      claimsC["cfsif:tenant"] === "brazil-signs" && claimsC["cfsif:location"] === "AKvq7W5VLWwZ6AKIcQcM",
      `tenant=${claimsC["cfsif:tenant"]} location=${claimsC["cfsif:location"]}`);

    const C = await callAllToolsTolerant(BASE, tokC.access_token, "brazil-signs");
    const CRM_LIST_TOOLS = ["list_recent_leads", "list_recent_conversations", "list_appointments"];
    const crmC = C.filter((c) => CRM_LIST_TOOLS.includes(c.tool));
    check("T9", "sin token GHL, las tools del CRM del piloto responden VACÍAS con fuente declarada (sample)",
      crmC.length === 3 && crmC.every((c) =>
        c.data && !c.data.error && c.data.tenant === "brazil-signs" &&
        c.data.dataSource === "sample" && Array.isArray(c.data.data) && c.data.data.length === 0),
      crmC.map((c) => `${c.tool}:${c.data?.dataSource}:${Array.isArray(c.data?.data) ? c.data.data.length : "?"}`).join(", "));
    const houseC = C.filter((c) => !CRM_LIST_TOOLS.includes(c.tool));
    check("T9", "sin datos de la casa sembrados, sus tools de la casa responden error declarado (tenant + fuente, cero datos)",
      houseC.length === 4 && houseC.every((c) =>
        c.data && typeof c.data.error === "string" && c.data.tenant === "brazil-signs" &&
        typeof c.data.dataSource === "string" && !("data" in c.data)),
      houseC.map((c) => `${c.tool}:${c.data?.dataSource}`).join(", "));
    const textC = C.map((c) => c.text).join("\n");
    const markersC = ["brazil-signs", "Brazil Signs", "AKvq7W5VLWwZ6AKIcQcM"];
    const leakIntoC = [...markersA, ...markersB].filter((m) => textC.includes(JSON.stringify(m)));
    const leakFromC = markersC.filter((m) => textA.includes(JSON.stringify(m)) || textB.includes(JSON.stringify(m)));
    check("T9", "barrido cruzado a tres bandas: ningún dato de A/B aparece con el token del piloto, ni sus marcadores en A/B",
      leakIntoC.length === 0 && leakFromC.length === 0,
      leakIntoC.length || leakFromC.length ? `fugas: ${[...leakIntoC, ...leakFromC].join(" | ")}` : `${markersA.length + markersB.length} marcadores ajenos y ${markersC.length} propios verificados`);

    // El consentimiento solo admite ubicaciones de la PROPIA identidad:
    const crossC = await oauthConsentAttempt(BASE, {
      username: "op-c", password: USERS["op-c"].password,
      locationId: "UXymvK0RPNvxAukFreXr", // ubicación del tenant cero
    });
    check("T9", "el usuario del piloto NO puede elegir la ubicación del tenant cero (403, sin código)",
      crossC.status === 403 && !crossC.location.includes("code="), `HTTP ${crossC.status}`);
    const crossA = await oauthConsentAttempt(BASE, {
      username: "op-a", password: USERS["op-a"].password,
      locationId: "AKvq7W5VLWwZ6AKIcQcM", // ubicación del piloto
    });
    check("T9", "el usuario del tenant cero NO puede elegir la ubicación del piloto (403, sin código)",
      crossA.status === 403 && !crossA.location.includes("code="), `HTTP ${crossA.status}`);

    // ═══ T6: tokens inválidos / expirados / firma ajena ═══════════════════
    const flipped = tokA.access_token.slice(0, -2) + (tokA.access_token.endsWith("AA") ? "BB" : "AA");
    const rFlip = await mcp(BASE, flipped, "tools/list");
    check("T6", "token con firma alterada → 401", rFlip.status === 401);

    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const foreignJwk = publicKey.export({ format: "jwk" });
    void foreignJwk;
    const now = Math.floor(Date.now() / 1000);
    const header = Buffer.from(JSON.stringify({ alg: "RS256", typ: "at+jwt", kid: "cfsif-mcp-2026-01" })).toString("base64url");
    const payload = Buffer.from(JSON.stringify({
      iss: BASE, sub: "user-cfsif-owner", aud: `${BASE}/mcp`, iat: now, exp: now + 600,
      jti: "foreign-1", scope: "operation:read factory:read",
      "cfsif:tenant": "cfsif", "cfsif:location": "UXymvK0RPNvxAukFreXr", "cfsif:role": "owner",
    })).toString("base64url");
    const { createSign } = await import("node:crypto");
    const signer = createSign("RSA-SHA256");
    signer.update(`${header}.${payload}`);
    const foreignToken = `${header}.${payload}.${signer.sign(privateKey).toString("base64url")}`;
    const rForeign = await mcp(BASE, foreignToken, "tools/list");
    check("T6", "token firmado con clave ajena (claims perfectos) → 401", rForeign.status === 401);

    const tokExp = await oauthFlow(BASE_EXP, {
      username: "op-a", password: USERS["op-a"].password,
      locationId: "UXymvK0RPNvxAukFreXr",
      scope: "operation:read factory:read",
    });
    await new Promise((r) => setTimeout(r, 2600));
    const rExp = await mcp(BASE_EXP, tokExp.access_token, "tools/list");
    check("T6", "token expirado (TTL 2 s) → 401", rExp.status === 401);

    const rNone = await mcp(BASE, null, "tools/list");
    const rGarbage = await mcp(BASE, "esto-no-es-un-token", "tools/list");
    check("T6", "sin token → 401 y token basura → 401", rNone.status === 401 && rGarbage.status === 401);

    // ═══ T7: enforcement de scopes ════════════════════════════════════════
    const tokFactoryOnly = await oauthFlow(BASE, {
      username: "op-a", password: USERS["op-a"].password,
      locationId: "UXymvK0RPNvxAukFreXr",
      scope: "factory:read",
    });
    const listFactory = await mcp(BASE, tokFactoryOnly.access_token, "tools/list");
    const listLine = listFactory.text.split("\n").find((l) => l.startsWith("data: "));
    const toolNames = JSON.parse(listLine.slice(6)).result.tools.map((t) => t.name).sort();
    check("T7", "token solo factory:read ve ÚNICAMENTE las 2 tools de fábrica",
      JSON.stringify(toolNames) === JSON.stringify(["get_activation_checklist", "get_deployment_status"]),
      toolNames.join(", "));
    const callDenied = await mcp(BASE, tokFactoryOnly.access_token, "tools/call", { name: "get_employee_status", arguments: {} });
    check("T7", "token sin operation:read no puede llamar get_employee_status (la tool no existe para él)",
      callDenied.status === 200 && (callDenied.text.includes("error") || callDenied.text.includes("not found") || callDenied.text.includes("unknown")),
      callDenied.text.slice(0, 120).replace(/\n/g, " "));
    const listFull = await mcp(BASE, tokA.access_token, "tools/list");
    const fullLine = listFull.text.split("\n").find((l) => l.startsWith("data: "));
    const fullNames = JSON.parse(fullLine.slice(6)).result.tools.map((t) => t.name).sort();
    check("T7", "ni con scope completo existe tool de escritura/borrado/dinero (solo las 7 de lectura)",
      JSON.stringify(fullNames) === JSON.stringify([...ALL_TOOLS].sort()),
      fullNames.join(", "));

    // ═══ T8: auditoría completa y por tenant ══════════════════════════════
    await new Promise((r) => setTimeout(r, 400)); // flush del appendFileSync
    if (WORKER) {
      // Sin sistema de archivos: las filas de auditoría salen del stdout de
      // wrangler dev (console.log del Worker), extraídas como JSON plano.
      const captured = workerStdout.join("");
      const lines = captured.match(/\{"audit":true[^\n]*?\}/g) ?? [];
      writeFileSync(AUDIT_FILE, lines.join("\n") + "\n");
    }
    const auditLines = readFileSync(AUDIT_FILE, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
    let t8ok = auditLines.length >= [...expectedAudit.values()].reduce((a, b) => a + b, 0);
    let detail = `${auditLines.length} filas de auditoría`;
    for (const [key, count] of expectedAudit) {
      const [tenant, tool] = key.split("|");
      const found = auditLines.filter((l) => l.tenant === tenant && l.tool === tool && l.result === "ok").length;
      if (found < count) { t8ok = false; detail += ` · faltan ${key}: ${found}/${count}`; }
    }
    const identitiesOk = auditLines.every((l) => typeof l.identity === "string" && l.identity.length > 0);
    check("T8", "cada llamada dejó su fila de auditoría con tenant e identidad correctos",
      t8ok && identitiesOk, detail);

    // ── Rotación de refresh + detección de reutilización (endurece T6) ────
    const doRefresh = (refreshToken, clientId) =>
      fetch(`${BASE}/oauth/token`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: refreshToken,
          client_id: clientId,
        }),
      });
    const rot1 = await doRefresh(tokB.refresh_token, tokB.clientId);
    const rotated = rot1.ok ? await rot1.json() : null;
    check("OAuth", "rotación de refresh token emite un par nuevo", rot1.ok && !!rotated?.access_token, `HTTP ${rot1.status}`);
    if (rotated) {
      const okCall = await mcp(BASE, rotated.access_token, "tools/call", { name: "get_minutes_usage", arguments: {} });
      check("OAuth", "el access token rotado funciona", okCall.status === 200);
      const reuse = await doRefresh(tokB.refresh_token, tokB.clientId);
      check("OAuth", "REUTILIZAR el refresh anterior → invalid_grant (posible robo)", reuse.status === 400, `HTTP ${reuse.status}`);
      const afterRevoke = await mcp(BASE, rotated.access_token, "tools/call", { name: "get_minutes_usage", arguments: {} });
      check("OAuth", "tras la reutilización, la familia entera queda revocada (access → 401)", afterRevoke.status === 401, `HTTP ${afterRevoke.status}`);
      const rot2 = await doRefresh(rotated.refresh_token, tokB.clientId);
      check("OAuth", "y el refresh nuevo también muere con la familia", rot2.status === 400, `HTTP ${rot2.status}`);
    }
    const noClient = await fetch(`${BASE}/oauth/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: "lo-que-sea" }),
    });
    check("OAuth", "refresh sin autenticar el cliente → rechazado", noClient.status === 400 || noClient.status === 401, `HTTP ${noClient.status}`);
  } finally {
    stopServer(srvMain);
    stopServer(srvExp);
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\n══ RESULTADO: ${results.length - failed.length}/${results.length} verificaciones superadas ══`);
  process.exit(failed.length === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error("ERROR en la suite:", err);
  process.exit(1);
});
