# Prueba local del servidor MCP de Carriersfy — evidencia

**Fecha:** 2026-12-01 · **Entorno:** VM local, Node v24.22.1, SDK oficial de MCP `@modelcontextprotocol/sdk` v1.32.2, TypeScript compilado sin errores (`tsc --noEmit` = OK).
**Modo:** andamiaje con datos de EJEMPLO (ningún dato real, ninguna credencial real). Servidor arrancado con `npm start` en `http://localhost:3000/mcp`, tokens ficticios de desarrollo de `.env.example`.

## Resultado: 8/8 verificaciones superadas

| # | Verificación | Resultado |
|---|---|---|
| 1 | `initialize` (JSON-RPC) | ✅ Responde `protocolVersion 2025-03-26`, `serverInfo: carriersfy-mcp 0.1.0` |
| 2 | `tools/list` | ✅ Lista exactamente las 7 tools de solo lectura del MVP (sin ninguna de escritura) |
| 3 | `tools/call get_employee_status` (tenant cfsif) | ✅ Devuelve a «Sofify», activa, 5 canales conectados |
| 4 | `tools/call get_minutes_usage` (tenant cfsif) | ✅ 146 / 1.000 min (14,6 %) |
| 5 | `tools/call get_minutes_usage` (tenant cliente-demo) | ✅ 812 / 1.000 min (81,2 %, nearLimit) — datos distintos, como debe ser |
| 6 | **Aislamiento:** token de cfsif + parámetro `locationId: "cliente-demo"` | ✅ Devuelve los datos de **cfsif** (146 min): el parámetro no se lee en ninguna ruta de código; el tenant sale solo del token |
| 7 | Sin token | ✅ HTTP 401 |
| 8 | Token inválido | ✅ HTTP 401 |

Además se llamaron con éxito las 5 tools restantes (`list_recent_leads`, `list_recent_conversations` con `onlyWaiting`, `list_appointments`, `get_deployment_status`, `get_activation_checklist`) — salida en la segunda parte. Cada llamada dejó su línea de auditoría en el log del servidor, p. ej.:

```json
{"audit":true,"at":"2026-12-01T22:45:15.773Z","tenant":"cfsif","role":"owner","via":"dev-token","tool":"get_employee_status","result":"ok"}
{"audit":true,"at":"2026-12-01T22:45:15.796Z","tenant":"cliente-demo","role":"owner","via":"dev-token","tool":"get_minutes_usage","result":"ok"}
```

---

## Salida cruda — `npm run smoke` (scripts/smoke-test.sh)

```
════════ 1) initialize (tenant cero: cfsif) ════════
event: message
data: {"result":{"protocolVersion":"2025-03-26","capabilities":{"tools":{"listChanged":true}},"serverInfo":{"name":"carriersfy-mcp","version":"0.1.0"}},"jsonrpc":"2.0","id":1}


════════ 2) tools/list ════════
event: message
data: {"result":{"tools":[{"name":"get_employee_status","description":"Returns the current status of the authenticated business's Digital Employee: whether it is active or paused (and why), which channels are connected (voice, WhatsApp, SMS, email, web chat), its last activity time, and any open alerts. The business is determined by the access token; this tool cannot query any other business.","inputSchema":{"$schema":"http://json-schema.org/draft-07/schema#","type":"object","properties":{}},"execution":{"taskSupport":"forbidden"}},{"name":"get_minutes_usage","description":"Returns the authenticated business's Digital Employee voice-minutes usage for the current billing cycle: plan name, cycle dates, minutes used, plan limit, percentage used, projected end-of-cycle minutes, and whether usage is close to the plan limit (nearLimit). The business is determined by the access token.","inputSchema":{"$schema":"http://json-schema.org/draft-07/schema#","type":"object","properties":{}},"execution":{"taskSupport":"forbidden"}},{"name":"list_recent_leads","description":"Lists the most recent leads captured for the authenticated business by its Digital Employee: name, date received, channel, and status. This is the new-customer evidence the employee generates. Optional parameters: limit (1-50, default 10) and days (1-90, default 30). The business is determined by the access token.","inputSchema":{"type":"object","properties":{"limit":{"type":"integer","minimum":1,"maximum":50,"default":10},"days":{"type":"integer","minimum":1,"maximum":90,"default":30}},"additionalProperties":false,"$schema":"http://json-schema.org/draft-07/schema#"},"execution":{"taskSupport":"forbidden"}},{"name":"list_recent_conversations","description":"Lists recent conversations of the authenticated business with a short summary for each: contact name, channel, last message time, who answered (employee, human, or waiting), waiting time when applicable, and topic. Optional parameters: limit (1-50, default 10) and onlyWaiting (boolean, default false) to list only conversations still waiting for a reply. The business is determined by the access token.","inputSchema":{"type":"object","properties":{"limit":{"type":"integer","minimum":1,"maximum":50,"default":10},"onlyWaiting":{"type":"boolean","default":false}},"additionalProperties":false,"$schema":"http://json-schema.org/draft-07/schema#"},"execution":{"taskSupport":"forbidden"}},{"name":"list_appointments","description":"Lists appointments of the authenticated business for a time range: 'today', 'next_7_days' (default), or 'next_30_days'. Each appointment includes client name, service, start time, and status. The business is determined by the access token.","inputSchema":{"type":"object","properties":{"range":{"type":"string","enum":["today","next_7_days","next_30_days"],"default":"next_7_days"}},"additionalProperties":false,"$schema":"http://json-schema.org/draft-07/schema#"},"execution":{"taskSupport":"forbidden"}},{"name":"get_deployment_status","description":"Returns which of Carriersfy's 8 factory stages (1 Design, 2 Train, 3 Integrate, 4 Test, 5 Certify, 6 Deploy, 7 Monitor, 8 Improve) the authenticated business's Digital Employee is currently in, the state of every stage, and what is still required to advance. The business is determined by the access token.","inputSchema":{"$schema":"http://json-schema.org/draft-07/schema#","type":"object","properties":{}},"execution":{"taskSupport":"forbidden"}},{"name":"get_activation_checklist","description":"Returns the activation checklist of the authenticated business: each setup item (phone number, connected channels, calendar, business hours, knowledge base), whether it is complete or pending, and who owns each pending item (the client or Carriersfy). The business is determined by the access token.","inputSchema":{"$schema":"http://json-schema.org/draft-07/schema#","type":"object","properties":{}},"execution":{"taskSupport":"forbidden"}}]},"jsonrpc":"2.0","id":2}


════════ 3) tools/call get_employee_status (cfsif) ════════
event: message
data: {"result":{"content":[{"type":"text","text":"{\n  \"tenant\": \"cfsif\",\n  \"role\": \"owner\",\n  \"dataSource\": \"sample\",\n  \"tool\": \"get_employee_status\",\n  \"data\": {\n    \"businessName\": \"Carriersfy SI Factory\",\n    \"employeeName\": \"Sofify\",\n    \"status\": \"active\",\n    \"pauseReason\": null,\n    \"channels\": {\n      \"voice\": \"connected\",\n      \"whatsapp\": \"connected\",\n      \"sms\": \"connected\",\n      \"email\": \"connected\",\n      \"webchat\": \"connected\"\n    },\n    \"lastActivityAt\": \"2026-12-01T21:45:10.521Z\",\n    \"openAlerts\": []\n  }\n}"}],"structuredContent":{"tenant":"cfsif","role":"owner","dataSource":"sample","tool":"get_employee_status","data":{"businessName":"Carriersfy SI Factory","employeeName":"Sofify","status":"active","pauseReason":null,"channels":{"voice":"connected","whatsapp":"connected","sms":"connected","email":"connected","webchat":"connected"},"lastActivityAt":"2026-12-01T21:45:10.521Z","openAlerts":[]}}},"jsonrpc":"2.0","id":3}


════════ 4) tools/call get_minutes_usage (cfsif) ════════
event: message
data: {"result":{"content":[{"type":"text","text":"{\n  \"tenant\": \"cfsif\",\n  \"role\": \"owner\",\n  \"dataSource\": \"sample\",\n  \"tool\": \"get_minutes_usage\",\n  \"data\": {\n    \"planName\": \"Esencial (ejemplo)\",\n    \"cycleStart\": \"2026-11-17\",\n    \"cycleEnd\": \"2026-12-17\",\n    \"minutesUsed\": 146,\n    \"minutesLimit\": 1000,\n    \"percentUsed\": 14.6,\n    \"projectedCycleEndMinutes\": 313,\n    \"nearLimit\": false\n  }\n}"}],"structuredContent":{"tenant":"cfsif","role":"owner","dataSource":"sample","tool":"get_minutes_usage","data":{"planName":"Esencial (ejemplo)","cycleStart":"2026-11-17","cycleEnd":"2026-12-17","minutesUsed":146,"minutesLimit":1000,"percentUsed":14.6,"projectedCycleEndMinutes":313,"nearLimit":false}}},"jsonrpc":"2.0","id":4}


════════ 5) tools/call get_minutes_usage (cliente-demo: debe dar OTROS números) ════════
event: message
data: {"result":{"content":[{"type":"text","text":"{\n  \"tenant\": \"cliente-demo\",\n  \"role\": \"owner\",\n  \"dataSource\": \"sample\",\n  \"tool\": \"get_minutes_usage\",\n  \"data\": {\n    \"planName\": \"Esencial (ejemplo)\",\n    \"cycleStart\": \"2026-11-10\",\n    \"cycleEnd\": \"2026-12-10\",\n    \"minutesUsed\": 812,\n    \"minutesLimit\": 1000,\n    \"percentUsed\": 81.2,\n    \"projectedCycleEndMinutes\": 1043,\n    \"nearLimit\": true\n  }\n}"}],"structuredContent":{"tenant":"cliente-demo","role":"owner","dataSource":"sample","tool":"get_minutes_usage","data":{"planName":"Esencial (ejemplo)","cycleStart":"2026-11-10","cycleEnd":"2026-12-10","minutesUsed":812,"minutesLimit":1000,"percentUsed":81.2,"projectedCycleEndMinutes":1043,"nearLimit":true}}},"jsonrpc":"2.0","id":5}


════════ 6) AISLAMIENTO: token de cfsif con parámetro locationId ajeno (debe ignorarse y devolver cfsif) ════════
event: message
data: {"result":{"content":[{"type":"text","text":"{\n  \"tenant\": \"cfsif\",\n  \"role\": \"owner\",\n  \"dataSource\": \"sample\",\n  \"tool\": \"get_minutes_usage\",\n  \"data\": {\n    \"planName\": \"Esencial (ejemplo)\",\n    \"cycleStart\": \"2026-11-17\",\n    \"cycleEnd\": \"2026-12-17\",\n    \"minutesUsed\": 146,\n    \"minutesLimit\": 1000,\n    \"percentUsed\": 14.6,\n    \"projectedCycleEndMinutes\": 313,\n    \"nearLimit\": false\n  }\n}"}],"structuredContent":{"tenant":"cfsif","role":"owner","dataSource":"sample","tool":"get_minutes_usage","data":{"planName":"Esencial (ejemplo)","cycleStart":"2026-11-17","cycleEnd":"2026-12-17","minutesUsed":146,"minutesLimit":1000,"percentUsed":14.6,"projectedCycleEndMinutes":313,"nearLimit":false}}},"jsonrpc":"2.0","id":6}


════════ 7) SIN token (debe ser 401) ════════
HTTP 401
════════ 8) Token inválido (debe ser 401) ════════
HTTP 401
```

---

## Salida cruda — llamadas a las 5 tools restantes (respuestas ya parseadas)

```
════════ tools/call list_recent_leads (token: dev-token-cfsif) ════════
{
  "tenant": "cfsif",
  "role": "owner",
  "dataSource": "sample",
  "tool": "list_recent_leads",
  "data": [
    {
      "name": "Barbería Demo Uno",
      "receivedAt": "2026-12-01T19:45:10.521Z",
      "channel": "Facebook",
      "status": "new"
    },
    {
      "name": "Taller Demo Dos",
      "receivedAt": "2026-12-01T13:45:10.521Z",
      "channel": "Web chat",
      "status": "contacted"
    }
  ]
}

════════ tools/call list_recent_conversations (token: dev-token-demo) ════════
{
  "tenant": "cliente-demo",
  "role": "owner",
  "dataSource": "sample",
  "tool": "list_recent_conversations",
  "data": [
    {
      "contactName": "Cliente Demo Alfa",
      "channel": "WhatsApp",
      "lastMessageAt": "2026-12-01T20:45:10.522Z",
      "answeredBy": "waiting",
      "waitingMinutes": 47,
      "topic": "¿Cuánto cuesta el servicio?"
    }
  ]
}

════════ tools/call list_appointments (token: dev-token-demo) ════════
{
  "tenant": "cliente-demo",
  "role": "owner",
  "dataSource": "sample",
  "tool": "list_appointments",
  "data": [
    {
      "clientName": "Cliente Demo Alfa",
      "service": "Servicio demo",
      "startsAt": "2026-12-03T09:00:00.000Z",
      "status": "confirmed"
    }
  ]
}

════════ tools/call get_deployment_status (token: dev-token-demo) ════════
{
  "tenant": "cliente-demo",
  "role": "owner",
  "dataSource": "sample",
  "tool": "get_deployment_status",
  "data": {
    "currentStage": 3,
    "currentStageName": "Integrate",
    "stages": [
      {
        "number": 1,
        "name": "Design",
        "state": "done"
      },
      {
        "number": 2,
        "name": "Train",
        "state": "done"
      },
      {
        "number": 3,
        "name": "Integrate",
        "state": "current"
      },
      {
        "number": 4,
        "name": "Test",
        "state": "pending"
      },
      {
        "number": 5,
        "name": "Certify",
        "state": "pending"
      },
      {
        "number": 6,
        "name": "Deploy",
        "state": "pending"
      },
      {
        "number": 7,
        "name": "Monitor",
        "state": "pending"
      },
      {
        "number": 8,
        "name": "Improve",
        "state": "pending"
      }
    ],
    "nextRequirements": [
      "Reconectar el canal de WhatsApp (pendiente del cliente: iniciar sesión de Meta).",
      "Confirmar el calendario del negocio."
    ]
  }
}

════════ tools/call get_activation_checklist (token: dev-token-demo) ════════
{
  "tenant": "cliente-demo",
  "role": "owner",
  "dataSource": "sample",
  "tool": "get_activation_checklist",
  "data": [
    {
      "key": "phone_number",
      "label": "Número de teléfono del empleado",
      "status": "complete",
      "owner": "carriersfy"
    },
    {
      "key": "channels",
      "label": "Canales conectados (voz, WhatsApp, SMS, email, chat web)",
      "status": "pending",
      "owner": "client"
    },
    {
      "key": "calendar",
      "label": "Calendario conectado",
      "status": "pending",
      "owner": "client"
    },
    {
      "key": "business_hours",
      "label": "Horario de atención definido",
      "status": "complete",
      "owner": "client"
    },
    {
      "key": "knowledge_base",
      "label": "Base de conocimiento del negocio",
      "status": "pending",
      "owner": "carriersfy"
    }
  ]
}

```

---

# FASE 1 COMPLETA — evidencia (2026-12-01, noche)

Ruta aprobada por Juan el 2026-12-01 18:17 EST: **B1** (el servidor de
autorización OAuth 2.1 se emite desde el mismo backend/motor — aquí: el
mismo proceso y proyecto que el MCP) y **B2** (el MCP vivirá en
`mcp.carriersfy.ai`). Estado de cierre en [`../FASE-1.md`](../FASE-1.md).

## Qué se construyó

- **OAuth 2.1 en el mismo servidor** (`src/oauth/`): metadata RFC 8414 +
  recurso protegido RFC 9728, JWKS propio, registro dinámico de clientes
  (RFC 7591), autorización con **PKCE S256 obligatorio**, login →
  **consentimiento donde el usuario elige SU ubicación** entre las ligadas
  a su identidad, token con claims firmados `cfsif:tenant` /
  `cfsif:location` / `cfsif:role`, **refresh rotativo con revocación de
  familia ante reutilización**, revocación RFC 7009. Firma RS256 con
  `node:crypto` (clave efímera de desarrollo si no hay env; en producción,
  JWK por variables de entorno).
- **`src/auth.ts` reescrito sobre el mismo contrato** `resolveTenant()`:
  el JWT manda; la vía de tokens de desarrollo del andamiaje queda solo
  como atajo local si `MCP_DEV_TOKENS` está definido (nunca en producción).
- **Proveedor real del tenant cero** (`src/data/ghl-provider.ts`): CRM en
  vivo vía API REST v2 de HighLevel (`services.leadconnectorhq.com`,
  header `Version: 2021-07-28`) para leads, conversaciones y citas de la
  ubicación `UXymvK0RPNvxAukFreXr`; datos de la casa vía almacén propio
  (`house-store`, destino: tablas `mcp_*` de Supabase). Cada respuesta
  declara su fuente: `live` / `house-store` / `sample`.
- **Enforcement de scopes en el registro de tools**: sin el scope del
  token, la tool no existe para esa conexión. Auditoría con identidad
  (`sub` + cliente OAuth) y salida JSONL opcional.
- **Esquema ampliado** (`db/schema.sql`): tablas `oauth_clients`,
  `oauth_authorization_codes`, `oauth_refresh_tokens` (hashes SHA-256,
  RLS activado sin políticas públicas) + semilla del tenant cero
  (`db/seed-tenant-zero.sql`).

## Pruebas ejecutadas

### Unitaria del verificador JWT — `npm run test:jwt` → 6/6 ✅

Token válido aceptado con sus claims; rechazados con la causa correcta:
expirado, audiencia ajena, emisor ajeno, payload manipulado y token firmado
con OTRA clave RSA (claims perfectos, firma inválida).

### Adaptador HighLevel — `npm run test:ghl` → 9/9 ✅

Contra un stub HTTP que reproduce las **formas reales de la API v2
capturadas en vivo** de la ubicación CFSIF vía el conector de la casa
(2026-12-01): `conversations/search` trae `lastMessageDirection`,
`lastManualMessageDate` (== `lastMessageDate` ⇒ humano; saliente sin marca
manual posterior ⇒ empleado; entrante ⇒ esperando) y `lastMessageType`
(`TYPE_FACEBOOK` → Facebook, etc.). Verificado el mapeo de leads,
conversaciones (empleado/espera/humano + `onlyWaiting`) y citas (calendario
`EWXMubZdAHCIfjGaZt2v` «Diagnóstico con el Arquitecto»), y que el Bearer
del tenant viaja en cada llamada sin salir del adaptador.

### Aislamiento T5–T8 — `npm run test:isolation` → 18/18 ✅

La suite levanta dos instancias (TTL normal y TTL de 2 s) y ejecuta el
**flujo OAuth completo** (DCR → authorize → login → consentimiento con
elección de ubicación → token con PKCE) para los dos tenants:

- **T5 — Barrido cruzado:** se extraen los valores de datos de cada tenant
  y se verifica que NINGÚN valor de B aparece como valor JSON en las
  respuestas de A ni viceversa (**21 marcadores de B, 28 de A, cero
  fugas**); cada envoltura declara su propio tenant.
- **T6 — Suplantación:** firma alterada → 401; token firmado con clave
  ajena y claims perfectos → 401; token expirado (TTL 2 s) → 401; sin
  token y token basura → 401. Extra: rotación de refresh funciona;
  **reutilizar un refresh viejo revoca la familia entera** (el access
  nuevo pasa a 401 y el refresh nuevo a 400); refresh sin autenticar el
  cliente → rechazado.
- **T7 — Scopes:** un token solo con `factory:read` ve ÚNICAMENTE
  `get_deployment_status` y `get_activation_checklist`, y llamar
  `get_employee_status` devuelve «tool not found»; ni con scope completo
  existe tool de escritura, borrado o dinero (solo las 7 de lectura).
- **T8 — Auditoría:** las 14 llamadas dejaron su fila con tenant e
  identidad correctos (una fila por llamada, contadas antes/después).

### Regresión del andamiaje — `npm run smoke` → 8/8 ✅

La prueba de humo original (vía tokens de desarrollo, solo local) sigue
pasando íntegra sobre el servidor nuevo, y el flujo OAuth con el usuario
de ejemplo del `.env` produce los claims exactos
(`cfsif:tenant=cfsif`, `cfsif:location=UXymvK0RPNvxAukFreXr`,
`cfsif:role=owner`, scopes de lectura).

**Resultado: T5–T8 SUPERADAS — la compuerta del diseño queda abierta en
local.** El piloto sigue prohibido hasta que Juan lo apruebe con este
resultado en la mano y el despliegue esté verificado desde fuera.

---

# PUERTO A CLOUDFLARE WORKERS — evidencia (2026-12-01, noche)

El servidor se portó a Cloudflare Workers (Worker «carriersfy-mcp», misma
cuenta de la casa que «sofify-factory-runtime», Custom Domain
`mcp.carriersfy.ai` declarado en `wrangler.toml`). Entorno de prueba: VM
local, **wrangler 4.170.0 / workerd real** (`wrangler dev`), SDK MCP
1.32.2. **Nada desplegado**: solo ejecución local.

## Qué se portó y cómo

- **Entrada nueva `src/worker.ts`**: handler `fetch` sin sockets ni
  `listen()`; transporte `WebStandardStreamableHTTPServerTransport` en
  modo sin estado, un `McpServer` por petición — el mismo patrón que en
  Node. Rutas: `/health`, las del OAuth y `POST /mcp` (GET/DELETE → 405,
  idéntico a Node).
- **JWT RS256 por WebCrypto**: `loadSigningKeysWeb()` importa el par JWK
  desde los secretos de entorno con `crypto.subtle.importKey` y firma /
  verifica con RSASSA-PKCS1-v1_5 + SHA-256. La lógica de `signJwt` /
  `verifyJwt` es la misma de Node; solo cambió la primitiva (detrás de la
  interfaz `SigningKeys`), que en Node sigue siendo `node:crypto`.
- **OAuth 2.1 SIN cambios de lógica**: los handlers de
  `src/oauth/server.ts` pasaron a ser neutros de plataforma (reciben
  query/body/cabeceras ya parseados y devuelven la respuesta como valor);
  Node los sirve con `src/oauth/express-adapter.ts` y Workers con el
  adaptador Fetch de `worker.ts`. Registro dinámico, PKCE S256,
  consentimiento con elección de ubicación, claims `cfsif:tenant`,
  refresh rotativo y revocación: idénticos.
- **Tools y adaptador de datos SIN cambios**: las 7 tools y el adaptador
  de HighLevel del tenant cero se reutilizan tal cual (la auditoría a
  archivo JSONL pasó a un sumidero inyectado: en Node lo aporta
  `src/index.ts` con `node:fs`; en Workers queda stdout/logs).
- **Almacenes en memoria tras sus interfaces** (OAuth + casa), por
  isolate: es la limitación conocida de esta fase; producción necesita el
  binding compartido (KV/D1) declarado en `wrangler.toml` y el RUNBOOK.
- `wrangler.toml` operativo en la raíz del servidor (`custom_domain =
  true` para `mcp.carriersfy.ai`, `nodejs_compat`, vars no secretas; los
  secretos solo como nombres en comentarios). El de `deploy/` quedó como
  puntero histórico.

## Regresión en Node tras la refactorización (la lógica no debía cambiar)

| Prueba | Resultado |
|---|---|
| `npx tsc --noEmit` (incluye `src/worker.ts`) | ✅ sin errores |
| `npm run test:jwt` | ✅ 6/6 |
| `npm run test:ghl` (adaptador HighLevel) | ✅ OK |
| `npm run smoke` (Node, tokens de desarrollo) | ✅ 8/8 |
| `npm run test:isolation` (Node) | ✅ **18/18** |

## Pruebas contra el Worker (workerd, `wrangler dev`)

### Humo — ✅ 8/8

Con `MCP_DEV_TOKENS` como var local: `initialize` responde
`serverInfo: carriersfy-mcp 0.2.0`; `tools/list` trae exactamente las 7
tools de solo lectura; `get_minutes_usage` → **146** (cfsif) y **812**
(cliente-demo); el parámetro `locationId` ajeno se ignora (devuelve 146);
sin token → **401**; token inválido → **401**. `/health` responde con
`runtime: "cloudflare-workers"`.

### Aislamiento T5–T8 — ✅ 18/18 (`npm run test:isolation:worker`)

La misma suite, con `MCP_TARGET=worker`: levanta dos instancias con
`wrangler dev` (TTL normal y TTL de 2 s) y repite el flujo OAuth completo
para los dos tenants. Resultado idéntico a Node: barrido cruzado sin
fugas (20 marcadores de B, 21 de A), firma alterada / clave ajena /
expirado / ausente → 401, enforcement de scopes (solo 2 tools con
`factory:read`; ninguna de escritura ni con scope completo), rotación de
refresh con revocación de familia, y **T8 superada recuperando las 14
filas de auditoría del stdout de wrangler dev** (en Workers no hay
sistema de archivos: la auditoría sale por `console.log`).

Notas del arnés (solo afectan a correr DOS `wrangler dev` a la vez en la
misma carpeta, no al Worker): cada instancia necesita su `--persist-to`
(dos workerd compartiendo `.wrangler/state` chocan con `SQLITE_BUSY`) y
su `--inspector-port` (el 9229 por defecto también choca). La suite ya lo
trae resuelto.

### Ruta de claves configuradas (la de producción) — ✅ 6/6

Prueba puntual con un par RSA generado fuera del Worker y pasado como
vars `OAUTH_JWK_PRIVATE` / `OAUTH_JWK_PUBLIC`: `/health` declara
`signingKey: "configured"`; el JWKS servido es la clave configurada; el
flujo OAuth completo emite token; **la firma hecha con WebCrypto dentro
del Worker verifica FUERA, con `node:crypto` y la clave pública
configurada**; los claims `cfsif:*` son correctos y `tools/call
get_minutes_usage` responde 146 con ese token.

**Resultado: el puerto a Workers pasa las mismas compuertas que Node
(humo 8/8, T5–T8 18/18) y la ruta de claves de producción está probada.
El despliegue queda reducido a `npx wrangler deploy` con una sesión de
Cloudflare con permisos completos (ver `deploy/RUNBOOK.md`).**
