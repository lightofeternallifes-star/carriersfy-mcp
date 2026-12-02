/**
 * Prueba del flujo OAuth 2.1 COMPLETO contra la URL PÚBLICA del MCP.
 *
 * Recorre: DCR → authorize → login → consent → token (PKCE S256) →
 * initialize → tools/list → tools/call get_employee_status → revoke.
 * Sirve para demostrar que el almacén compartido (Durable Object) hace el
 * flujo fiable entre isolates: cada paso es una petición HTTP nueva.
 *
 * Uso:
 *   MCP_TEST_USER=juan MCP_TEST_PASSWORD=<la del almacén de secretos> \
 *     node scripts/public-flow-test.mjs [baseUrl] [corridas]
 *
 * La contraseña entra SOLO por variable de entorno; nunca se imprime.
 * Sale con código 0 solo si TODAS las corridas pasan enteras.
 */
import { createHash, randomBytes } from "node:crypto";

const BASE = (process.argv[2] ?? "https://mcp.carriersfy.ai").replace(/\/+$/, "");
const RUNS = Number(process.argv[3] ?? 3);
const USERNAME = process.env.MCP_TEST_USER ?? "juan";
const PASSWORD = process.env.MCP_TEST_PASSWORD ?? "";
const LOCATION_ID = "UXymvK0RPNvxAukFreXr"; // tenant cero (CFSIF)
const REDIRECT_URI = "https://localhost:8931/callback";

if (!PASSWORD) {
  console.error("Falta MCP_TEST_PASSWORD en el entorno.");
  process.exit(2);
}

const b64url = (buf) =>
  buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

function extractInput(html, name) {
  const m = html.match(
    new RegExp(`name="${name}"[^>]*value="([^"]+)"|value="([^"]+)"[^>]*name="${name}"`),
  );
  return m ? (m[1] ?? m[2]) : undefined;
}

async function mcpCall(accessToken, id, method, params) {
  const res = await fetch(`${BASE}/mcp`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${accessToken}`,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
  });
  const text = await res.text();
  if ((res.headers.get("content-type") ?? "").includes("text/event-stream")) {
    const messages = text
      .split("\n")
      .filter((l) => l.startsWith("data:"))
      .map((l) => JSON.parse(l.slice(5)));
    return { status: res.status, msg: messages.find((m) => m.id === id) ?? messages.at(-1) };
  }
  return { status: res.status, msg: JSON.parse(text) };
}

async function oneRun(n) {
  const tag = `corrida ${n}`;
  const step = (name, ok, detail = "") => {
    console.log(`${ok ? "✅" : "❌"} [${tag}] ${name}${detail ? ` — ${detail}` : ""}`);
    if (!ok) throw new Error(`${tag}: falló ${name}`);
  };

  // 1) Registro dinámico de cliente (RFC 7591), cliente público + PKCE.
  const reg = await fetch(`${BASE}/oauth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      client_name: "Prueba de flujo público (almacén compartido)",
      redirect_uris: [REDIRECT_URI],
      token_endpoint_auth_method: "none",
    }),
  });
  const regBody = await reg.json();
  step("DCR /oauth/register", reg.status === 201 && Boolean(regBody.client_id), `HTTP ${reg.status}`);
  const clientId = regBody.client_id;

  // 2) Authorize → pantalla de login con pending_id.
  const verifier = b64url(randomBytes(32));
  const challenge = b64url(createHash("sha256").update(verifier).digest());
  const authUrl = new URL(`${BASE}/oauth/authorize`);
  authUrl.searchParams.set("client_id", clientId);
  authUrl.searchParams.set("redirect_uri", REDIRECT_URI);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("code_challenge", challenge);
  authUrl.searchParams.set("code_challenge_method", "S256");
  authUrl.searchParams.set("state", `estado-${n}`);
  const authRes = await fetch(authUrl);
  const authHtml = await authRes.text();
  const pendingId = extractInput(authHtml, "pending_id");
  step("GET /oauth/authorize (login)", authRes.status === 200 && Boolean(pendingId), `HTTP ${authRes.status}`);

  // 3) Login del operador → pantalla de consentimiento con consent_id.
  const loginRes = await fetch(`${BASE}/oauth/login`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ pending_id: pendingId, username: USERNAME, password: PASSWORD }),
  });
  const loginHtml = await loginRes.text();
  const consentId = extractInput(loginHtml, "consent_id");
  step("POST /oauth/login", loginRes.status === 200 && Boolean(consentId), `HTTP ${loginRes.status}`);

  // 4) Consentimiento (ubicación del tenant cero) → 302 con code.
  const consentRes = await fetch(`${BASE}/oauth/consent`, {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ consent_id: consentId, location_id: LOCATION_ID, approve: "1" }),
  });
  const location = consentRes.headers.get("location") ?? "";
  const code = new URL(location).searchParams.get("code");
  step("POST /oauth/consent → code", consentRes.status === 302 && Boolean(code), `HTTP ${consentRes.status}`);

  // 5) Canje del código por tokens (PKCE).
  const tokenRes = await fetch(`${BASE}/oauth/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: REDIRECT_URI,
      client_id: clientId,
      code_verifier: verifier,
    }),
  });
  const tokens = await tokenRes.json();
  step("POST /oauth/token (PKCE)", tokenRes.status === 200 && Boolean(tokens.access_token), `HTTP ${tokenRes.status}`);
  const accessToken = tokens.access_token;

  // 6) MCP: initialize → tools/list → tools/call get_employee_status.
  const init = await mcpCall(accessToken, 1, "initialize", {
    protocolVersion: "2025-03-26",
    capabilities: {},
    clientInfo: { name: "public-flow-test", version: "1.0.0" },
  });
  step("MCP initialize", init.status === 200 && Boolean(init.msg?.result), `HTTP ${init.status}`);

  const list = await mcpCall(accessToken, 2, "tools/list", {});
  const toolNames = (list.msg?.result?.tools ?? []).map((t) => t.name);
  step(
    "MCP tools/list",
    toolNames.length === 7 && toolNames.includes("get_employee_status"),
    toolNames.join(", "),
  );

  const call = await mcpCall(accessToken, 3, "tools/call", {
    name: "get_employee_status",
    arguments: {},
  });
  const callText = JSON.stringify(call.msg?.result ?? call.msg ?? {});
  step(
    "MCP tools/call get_employee_status",
    call.status === 200 && !call.msg?.error && callText.length > 50,
    callText.slice(0, 160),
  );

  // 7) Higiene: revocar el refresh token emitido en esta corrida.
  if (tokens.refresh_token) {
    const rev = await fetch(`${BASE}/oauth/revoke`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token: tokens.refresh_token, client_id: clientId }),
    });
    step("POST /oauth/revoke (limpieza)", rev.status === 200, `HTTP ${rev.status}`);
  }
}

let failures = 0;
for (let i = 1; i <= RUNS; i++) {
  try {
    await oneRun(i);
  } catch (err) {
    failures++;
    console.error(`❌ corrida ${i} FALLÓ: ${err.message}`);
  }
}
console.log(
  failures === 0
    ? `\n══ RESULTADO: ${RUNS}/${RUNS} corridas completas contra ${BASE} ══`
    : `\n══ RESULTADO: ${RUNS - failures}/${RUNS} corridas completas (${failures} fallidas) ══`,
);
process.exit(failures === 0 ? 0 : 1);
