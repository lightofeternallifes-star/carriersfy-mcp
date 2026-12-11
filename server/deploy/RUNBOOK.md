# Despliegue en mcp.carriersfy.ai — runbook y estado

**Estado (2026-12-11 ~08:5x EST): ✅ FASE 1.1 EN PRODUCCIÓN — Worker
versión `0c1bf8f5-0596-4596-8506-d4c5ab7e6852`, código en `main` de
GitHub commit `6f388771`.** Paginación por cursor + totales verificada en
vivo con tenant cero y Brazil Signs (totales contrastados contra la API
de HighLevel por vía directa: 669 leads / 786 conversaciones en BS,
solape 0 entre páginas). Regresión completa en verde antes de desplegar
(tsc, pagination 7/7, ghl 18/18, jwt 6/6, isolation 25/25 en Node y
Worker). Reporte: `../../REPORTE-PRODUCCION-FASE-1.1.md`.

**Estado (2026-12-01 21:31 EST): ✅ DESPLEGADO EN PRODUCCIÓN CON ALMACÉN
COMPARTIDO — FLUJO OAUTH FIABLE.**
Token nuevo «Bodhify Workers Deploy» creado por Juan y guardado en el
conector (5 permisos exactos). Wrangler operado con el sustituto `hsurr:`
en `CLOUDFLARE_API_TOKEN` (Sentinel lo intercambia al salir a
api.cloudflare.com) — ruta probada con `whoami`, `secret put` ×4 y
`deploy`. Worker «carriersfy-mcp» versión actual
`e4b54207-8e48-4ad3-94ca-21a66a1450b1` (redespliegue 2026-12-02 ~00:20 EST:
ruta pública del icono del listing — GET/HEAD `/icon.png` y
`/favicon.ico` sirven los bytes exactos del emblema oficial 512×512
desde `src/icon.ts`, sha256
`39ce508c1b16db4145f760d9db3f012ed31017532b5fa304f7448add2c938ad1`,
verificado byte a byte contra `documentacion/icono-listing.png`;
antes, 2026-12-02 ~00:00 EST, la `36ce3f71…` redesplegó el código de
c027e16 con la auditoría de TTL de la cadena OAuth verificada en vivo a
ritmo humano — pendiente 600 s, sesión de consentimiento 600 s, código
300 s; flujo completo con 240 s + 120 s de demoras OK); el Custom Domain creó el DNS de
mcp.carriersfy.ai solo. Verificación: `/health` OK (runtime
cloudflare-workers, signingKey configured, **oauthStore:
"durable-object"**, tenantZeroLive: false — falta el token GHL del
tenant cero), `/mcp` sin token → 401 con WWW-Authenticate, metadata
OAuth completa, 4 secretos presentes. Copia maestra de los secretos
generados (par JWK + identidad + usuario operador) en
`~/.mcp-carriersfy-secrets.json` (permisos 600, fuera de todo repo).

**✅ ACTUALIZACIÓN (2026-12-02 ~00:45 EST) — MULTI-TENANT REAL Y PRIMER
CLIENTE PILOTO: BRAZIL SIGNS.** Worker versión
`ce8dcce3-9b38-49fc-b0d5-5e7542ccddb0` (commit local `874eb5a`). El token
de HighLevel pasó a ser POR TENANT: `config.ghlAccessTokens` lee el
secreto propio de cada tenant (`cfsif` → `GHL_TENANT_ZERO_ACCESS_TOKEN`;
`brazil-signs` → `GHL_BS_ACCESS_TOKEN`) y desapareció el caso especial
del tenant cero en `worker.ts`/`index.ts`. `/health` declara el estado
por tenant (`tenants`): `cfsif: "live"`,
`brazil-signs: "registered-pending-token"`. El tenant `brazil-signs`
(locationId `AKvq7W5VLWwZ6AKIcQcM`) quedó registrado en
`MCP_TENANT_LOCATIONS` y con cuenta de acceso propia para Carlos
Bentancourt (usuario `carlos-brazil-signs`, rol owner, identidad con UNA
sola ubicación: la suya; credencial SOLO en
`~/.mcp-carriersfy-secrets.json`, clave `BS_PILOT_ACCOUNT`, y en los
secretos `OAUTH_IDENTITIES`/`OAUTH_DEV_USERS` del Worker, actualizados
en este despliegue). **Falta UN solo paso para que Brazil Signs lea sus
datos en vivo: crear su Private Integration en la ubicación BS y pegar
su token como secreto `GHL_BS_ACCESS_TOKEN` (de panel a panel, como el
tenant cero).** Sin ese secreto, sus tools del CRM responden listas
vacías con fuente declarada `sample` y las de la casa error declarado
(tenant + fuente, cero datos) — verificado en producción con el flujo
completo de su cuenta (consentimiento con un solo radio = su ubicación,
claims `brazil-signs`/`AKvq7W5VLWwZ6AKIcQcM`, tools/list 7/7). Las tools
de la casa (estado, minutos, etapa, checklist) seguirán respondiendo ese
error declarado hasta que el almacén de la casa siembre los datos de BS:
el CRM en vivo no depende de eso. Compuertas de este despliegue:
`tsc --noEmit` limpio; aislamiento **24/24 en Node y 24/24 en Worker**
(las 18 previas intactas + nueva sección **T9**: tercer tenant sin
token — claims, respuestas vacías/declaradas, barrido cruzado a tres
bandas con 50/41 marcadores, y consentimiento cruzado rechazado con 403
en ambos sentidos); adaptador GHL contra stub ✅; flujo público del
tenant cero 1/1 sin regresión tras el despliegue.

**✅ RESUELTO (2026-12-01 21:31 EST) — almacén compartido:** el flujo
OAuth en producción era intermitente porque los almacenes en memoria
vivían por isolate. Ahora el almacén OAuth vive en un **Durable Object
global** (binding `OAUTH_DO`, clase `OAuthStoreDO`, migración
`v1-oauth-store-do` con `new_sqlite_classes`; código en
`src/oauth/do-store.ts`). La interfaz `OAuthStore` pasó a asíncrona y
las sesiones de consentimiento — antes un Map en el proceso, otra fuente
de intermitencia entre login y consent — viven también en el almacén
(`putConsentSession`/`takeConsentSession`). **Por qué DO y no KV:** el
token de la casa no tiene el permiso «Workers KV Storage» (crear Y
listar namespaces KV → Authentication error [code: 10000], verificado
dos veces) y D1 exige su propio permiso igualmente ausente; los DO
nacen con el Workers Scripts: Edit que el token sí tiene. La
implementación KV (`src/oauth/kv-store.ts`) quedó lista y con
prioridad en `worker.ts`: si el token gana ese permiso, basta añadir el
binding `[[kv_namespaces]] MCP_KV`. Dentro del DO corre ese mismo
KvOAuthStore sobre `ctx.storage` (TTL emulado por envoltura), así que
ambas rutas comparten el mapa de claves. Bonus frente a KV: un solo DO
= consistencia fuerte y take* atómico.
**Evidencia:** `scripts/public-flow-test.mjs` contra
https://mcp.carriersfy.ai — DCR → authorize → login → consent
(ubicación `UXymvK0RPNvxAukFreXr`) → token PKCE → initialize →
tools/list (7) → tools/call `get_employee_status` (tenant `cfsif`,
fuente declarada `house-store`) → revoke: **6/6 corridas completas en
dos tandas de 3**. Regresión local tras el cambio de interfaz: tsc
limpio, aislamiento T5–T8 **18/18 en Node y 18/18 en modo Worker**
(el modo Worker ejercita el DO emulado en local, incluida la rotación
de refresh y la revocación de familia).
**El almacén de la casa sigue en memoria a propósito:** es de solo
lectura, se siembra idéntico desde fixtures en cada isolate y el flujo
OAuth no depende de él entre peticiones; su destino sigue siendo
Supabase cuando se asigne el proyecto.
El Worker «carriersfy-mcp» corre sobre workerd vía `wrangler dev` con las
mismas compuertas que Node: humo 8/8, aislamiento T5–T8 18/18 y ruta de
claves configuradas verificada (ver `../PRUEBA-LOCAL.md`, sección
«Workers»).

## Runtime (decisión CERRADA)

**Cloudflare Workers**, Worker nuevo «carriersfy-mcp» en la misma cuenta
de la casa donde vive el backend de la Connector Platform (el Worker
«sofify-factory-runtime»). Entrada `src/worker.ts` (transporte
`WebStandardStreamableHTTPServerTransport`, firma JWT por WebCrypto),
configuración en `../wrangler.toml`:

- `routes = [{ pattern = "mcp.carriersfy.ai", custom_domain = true }]` —
  al desplegar, Cloudflare crea el registro DNS automáticamente. **Ya no
  hace falta que Juan cree el registro a mano (la antigua Vía B queda
  absorbida por el propio despliegue).**
- `compatibility_flags = ["nodejs_compat"]` (node:crypto para hashes y
  aleatoriedad del almacén OAuth, Buffer, process.env).
- El servidor Node/Express (`src/index.ts`) sigue existiendo y probado:
  es el mismo código de negocio con otro adaptador HTTP.

## Por qué no se ha desplegado (el paso exacto que falta)

El token de Cloudflare guardado en el conector de la casa («Bodhify Pages
Deploy») tiene **un solo permiso: Account → Cloudflare Pages → Edit**. No
puede desplegar Workers ni tocar el DNS. Se necesita UNA de estas dos
vías:

- **Vía A:** un token de Cloudflare nuevo, guardado en la bóveda/conector,
  con permisos `Account → Workers Scripts → Edit` y `Zone → DNS → Edit`
  sobre la zona `carriersfy.ai`. Con ese token, Bodhify ejecuta el
  despliegue completo.
- **Vía B:** Juan ejecuta el comando de despliegue desde su Mac, donde su
  sesión de Cloudflare sí tiene permisos completos (mismos pasos de
  abajo, en su máquina).

## Despliegue (paso a paso)

Desde la carpeta del servidor (`~/workspace/mcp-carriersfy/server`), con
la sesión/token de la Vía A o B:

1. **Generar el par de claves de producción (una sola vez)** y guardarlo
   en la bóveda:

   ```bash
   node -e 'const {generateKeyPairSync}=require("node:crypto");
   const {privateKey,publicKey}=generateKeyPairSync("rsa",{modulusLength:2048});
   console.log("PRIVATE:", JSON.stringify(privateKey.export({format:"jwk"})));
   console.log("PUBLIC:", JSON.stringify(publicKey.export({format:"jwk"})));'
   ```

2. **Cargar los secretos del Worker** (una vez; se repite solo si rotan):

   ```bash
   npx wrangler secret put OAUTH_JWK_PRIVATE
   npx wrangler secret put OAUTH_JWK_PUBLIC
   npx wrangler secret put OAUTH_IDENTITIES
   npx wrangler secret put OAUTH_DEV_USERS
   npx wrangler secret put GHL_TENANT_ZERO_ACCESS_TOKEN
   ```

   Contenidos: los JWK del paso 1; `OAUTH_IDENTITIES` y `OAUTH_DEV_USERS`
   con las identidades/usuarios reales (hoy: tenant cero); el token de
   ubicación de HighLevel del tenant cero (lo custodia la Connector
   Platform, o un PIT de solo lectura de esa ubicación). Las variables NO
   secretas (`PUBLIC_BASE_URL`, `OAUTH_ACCESS_TOKEN_TTL_SECONDS`,
   `MCP_TENANT_LOCATIONS`) ya están en `[vars]` de `wrangler.toml`.
   `MCP_DEV_TOKENS` **no** se define en producción.

3. **Desplegar — UN solo comando:**

   ```bash
   npx wrangler deploy
   ```

4. **Verificación post-despliegue (obligatoria, abajo) antes de anunciar
   la URL.**

## Bindings de producción (estado)

| Binding | Estado |
|---|---|
| **Durable Object `OAUTH_DO`** (clase `OAuthStoreDO`, SQLite) | ✅ **CREADO y enlazado** en `wrangler.toml` (migración `v1-oauth-store-do`). Es el almacén OAuth compartido: clientes DCR, pendientes, sesiones de consentimiento, códigos, refresh tokens, índices de familia y revocaciones. Se eligió DO sobre KV por permisos del token (ver Estado, arriba); `KvOAuthStore` queda listo tras la misma interfaz por si el token gana «Workers KV Storage» (binding `MCP_KV`, con prioridad en `worker.ts`) |
| **Supabase** (`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` como secretos) | ⏳ Pendiente: cuando se asigne el proyecto de la casa al MCP — almacén de la casa (hoy `InMemoryHouseStore` sembrado, solo lectura) + tabla `mcp_audit_log` |
| — | La auditoría en Workers sale por `console.log` (Logs/Logpush de Cloudflare); no hay JSONL porque no hay sistema de archivos |

Secretos completos que el despliegue consume (solo nombres):
`OAUTH_JWK_PRIVATE`, `OAUTH_JWK_PUBLIC`, `OAUTH_IDENTITIES`,
`OAUTH_DEV_USERS`, `GHL_TENANT_ZERO_ACCESS_TOKEN` y, cuando exista el
proyecto, `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY`.

## Verificación post-despliegue (obligatoria antes de anunciar la URL)

1. `GET https://mcp.carriersfy.ai/health` → `mode: "phase-1"`,
   `runtime: "cloudflare-workers"`, `signingKey: "configured"`,
   `oauthStore: "durable-object"`, `tenantZeroLive: true` (hoy **false**:
   falta el token GHL del tenant cero; el resto pasa).
2. `POST https://mcp.carriersfy.ai/mcp` sin token → **401** con
   `WWW-Authenticate: Bearer resource_metadata=…`. ✅ verificado.
3. `GET https://mcp.carriersfy.ai/.well-known/oauth-authorization-server`
   → metadata con issuer `https://mcp.carriersfy.ai`. ✅ verificado.
4. Flujo OAuth completo contra el tenant cero y `tools/call`:
   ✅ **6/6 corridas** con `scripts/public-flow-test.mjs` (DCR →
   authorize → login → consent → token PKCE → initialize → tools/list
   → `get_employee_status` → revoke). Queda pendiente probarlo desde un
   cliente MCP de terceros (p. ej. MCP Inspector) antes del piloto.
5. Antes de cualquier piloto: repetir la suite de aislamiento contra la
   URL pública (adaptando el arnés de `scripts/isolation-tests.mjs` para
   no levantar instancias locales) — las corridas locales pasan 18/18
   en Node y en Workers.
