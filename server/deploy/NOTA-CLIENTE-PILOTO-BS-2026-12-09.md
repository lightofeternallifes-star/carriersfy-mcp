# Nota — Cliente OAuth del piloto Brazil Signs (2026-12-09)

**Incidente (≈13:29 EST):** Marice (Brazil Signs), al pulsar «Conectar» en su
conector de Claude, recibió de nuestro servidor «Solicitud no válida — El
cliente o la dirección de retorno no están registrados».

**Causa exacta:** en el formulario del conector de Claude, Marice tecleó como
**OAuth Client ID la llave que se le entregó** — su usuario del piloto
`carlos-brazil-signs` (la URL de autorización de su captura lo muestra:
`client_id=…carlos-brazil-signs&redirect_uri=https://claude.ai/api/mcp/auth_callback`).
Ese ID **nunca existió como cliente OAuth registrado**: lo que se le entregó
el 2026-12-03 fue la cuenta de login del consentimiento, no un cliente OAuth.
Y el alta administrativa solo generaba IDs `cfsif_<uuid>`: no había forma de
registrar el ID que su Claude ya estaba presentando.

**Arreglo aplicado (mismo día, ≈13:40–14:05 EST):**
1. **Código:** el alta administrativa (`POST /oauth/register`, sigue exigiendo
   el token de administración; el DCR público sigue CERRADO) acepta ahora un
   `client_id` **explícito opcional**, validado (`^[A-Za-z0-9._~-]{3,128}$`) y
   con rechazo de duplicados (409). Cambios en `src/oauth/server.ts`,
   `src/oauth/store.ts`, `src/oauth/kv-store.ts`, `src/oauth/do-store.ts`
   (nuevo tipo `RegisterClientInput`). `tsc --noEmit` limpio; verificación
   local del flujo completo 10/10 (incl. cierre sin token → 401).
2. **Despliegue:** Worker `carriersfy-mcp`, versión
   `a35143b9-28dd-4818-930d-8afd9fa47b0e`.
3. **Alta en producción:** cliente `carlos-brazil-signs` («Claude — Brazil
   Signs (piloto)»), público (sin secreto, PKCE), **solo lectura**
   (`operation:read factory:read`), redirect_uris =
   `["https://claude.ai/api/mcp/auth_callback"]` (el de su captura; el de
   claude.com NO se añadió: no consta que su flujo lo use).

**Verificación en producción (flujo simulado completo, 2 corridas):**
authorize con los parámetros exactos de Claude → **200 pantalla de login**
(ya no «Solicitud no válida») → login con las credenciales reales del piloto
(vigentes ✓) → consentimiento (ubicación `AKvq7W5VLWwZ6AKIcQcM`) → 302 con
code al callback de Claude → canje PKCE → token con claims
`cfsif:tenant=brazil-signs` → `tools/list` 7/7 → `tools/call
list_recent_conversations` con **datos EN VIVO** del tenant
(`dataSource: "live"`) → revocación de limpieza ✓. `/health`:
`brazil-signs: "live"`.

**Pendientes menores:**
- Una sesión de refresh de la primera corrida de simulación (se cortó la
  lectura SSE en el script Python) quedó sin revocar: pertenece al propio
  cliente/identidad del piloto, solo lectura, expira sola en 30 días.
- Si Marice reintentara desde claude.com (dominio nuevo de Claude) haría
  falta añadir `https://claude.com/api/mcp/auth_callback` a los redirect_uris
  del cliente (baja + realta administrativa; sin redespliegue).
- La suite `scripts/isolation-tests.mjs` sigue desactualizada frente al
  cierre del DCR (hace DCR sin token → 404): pendiente ya conocido del
  2026-12-08, no lo causó este cambio.

---

## Rotación de la clave del piloto (2026-12-09 ~15:30 EST)

**Motivo:** Marice reintentó la conexión y el login volvió a rechazar la
clave que ella tecleaba («Datos incorrectos»), aunque la credencial
almacenada pasaba en nuestras simulaciones (13:47 y 15:13). Para cerrar el
ciclo de prueba-y-error de su lado, Juan autorizó la acción definitiva:
generar una clave NUEVA, dejarla instalada y probada por nosotros antes de
que ella vuelva a tocar nada.

**Cambio aplicado:**
- Clave nueva generada para la cuenta `carlos-brazil-signs`: 16 caracteres,
  mayúsculas/minúsculas/dígitos, SIN caracteres ambiguos (sin 0/O/o, sin
  1/l/I) y sin símbolos — fácil de pegar y de teclear. (La clave en sí NO
  vive en esta nota: vive solo en `~/.mcp-carriersfy-secrets.json` y en el
  mensaje de entrega a Juan.)
- Instalada en el secreto del Worker `OAUTH_DEV_USERS`
  (`wrangler secret put`, Worker `carriersfy-mcp`) y sincronizada en el
  almacén local (`BS_PILOT_ACCOUNT` + `OAUTH_DEV_USERS`, permisos 600). La
  clave anterior quedó invalidada por la propia rotación.

**Verificación completa contra producción (tras la rotación):**
`/health` con `brazil-signs: "live"` → authorize con el cliente
`carlos-brazil-signs` → 200 pantalla de login → **control negativo: una
clave incorrecta es rechazada (401, «Datos incorrectos»)** → login con la
clave NUEVA aceptado → consentimiento (ubicación `AKvq7W5VLWwZ6AKIcQcM`) →
302 con código al callback de Claude → canje PKCE → token con claims
`sub=carlos-brazil-signs`, `cfsif:tenant=brazil-signs`,
`cfsif:location=AKvq7W5VLWwZ6AKIcQcM`, rol owner, scopes de solo lectura →
`tools/list` 7/7 → `tools/call list_recent_conversations` con datos EN VIVO
(`dataSource: "live"`) → sesión de prueba revocada ✓.

**Entrega:** mensaje exacto para que Juan lo copie y lo envíe a Marice por
WhatsApp en `~/workspace/mcp-carriersfy/MENSAJE-MARICE-CLAVE-NUEVA.txt`
(presentado como «le generamos una clave nueva», con la instrucción de
PEGAR en vez de teclear). Pendiente: que Marice conecte con la clave nueva
y envíe la captura de la pregunta de prueba.

---

## «Server not responding» tras autorizar — CAUSA RAÍZ (2026-12-09 ~15:50 EST)

**Síntoma:** Marice completó TODO el flujo OAuth en vivo con la clave nueva
(login ✓ → consentimiento «Elige tu negocio — Brazil Signs» → «Autorizar
acceso de solo lectura») y al volver a Claude el conector quedó en
**«Server not responding»** (con botón Reconnect). La autenticación ya no
era el problema.

**Causa raíz (probada contra producción el mismo día): la URL del conector.**
Las instrucciones entregadas a Marice decían añadir el conector con la URL
`https://mcp.carriersfy.ai` (la RAÍZ). Pero el Worker solo sirve el
transporte MCP en **`/mcp`**; la raíz responde 404 a todo. Claude usa la
URL tecleada en el conector **tal cual** como endpoint MCP (el descubrimiento
OAuth va por los `/.well-known/…` del host, que sí responden bien — por eso
el login y el consentimiento funcionaron de principio a fin). Tras el canje
del código, Claude hace `POST /` con `initialize` y recibe el 404 → declara
«Server not responding».

**Evidencia (2026-12-09 ~20:50 UTC, contra producción):**
- `POST https://mcp.carriersfy.ai/` (initialize, pv 2025-03-26, **con token
  válido del piloto recién emitido**) → **404** `{"error":"not_found"}`.
  Es EXACTAMENTE la respuesta que recibió el cliente real de Claude.
- `GET /` → 404 `{"error":"not_found"}` (sin 401 ni WWW-Authenticate: la
  raíz ni siquiera participa en el descubrimiento desde el path).
- Mismo patrón exacto del cliente de Claude contra `/mcp`, con el mismo
  token: `initialize` pv **2025-03-26 / 2025-06-18 / 2024-11-05** → 200
  `text/event-stream` con resultado correcto en las tres;
  `notifications/initialized` → **202**; `tools/list` → **200 con las 7
  tools**. El endpoint `/mcp` está sano con el patrón real, no solo con
  nuestras simulaciones (que siempre usaron `/mcp`: por eso nunca vieron
  el fallo).
- Descubrimiento íntegro: `/.well-known/oauth-protected-resource` (y
  `…/mcp`) → 200 con `resource: "https://mcp.carriersfy.ai/mcp"`;
  `/.well-known/oauth-authorization-server` → 200 completo;
  `POST /mcp` sin token → 401 con `WWW-Authenticate: Bearer
  resource_metadata="…"` correcto; `GET /mcp` → 405 JSON-RPC (correcto en
  modo sin estado). SDK en producción: `@modelcontextprotocol/sdk ^1.25.0`
  (soporta las tres versiones de protocolo probadas).
- ¿Se completó SU canje? No hay registro legible desde fuera (los refresh
  tokens viven en el Durable Object sin endpoint de lectura y no hay
  histórico de logs del Worker: `wrangler.toml` no habilita
  `[observability]` y el token de Cloudflare de la casa no tiene permiso
  de analítica; `wrangler tail` es solo en vivo). Inferencia con
  evidencia: ella superó el consentimiento (la última página nuestra) y
  el endpoint de token con su mismo `client_id` + PKCE completó el canje
  en la prueba idéntica de hoy (y en las simulaciones de las 13:47, 15:13
  y ~15:30); el estado «Server not responding» + Reconnect es el estado
  POST-autorización de Claude cuando falla el `initialize`, no un error
  de OAuth. Fuentes independientes documentan «Server not responding»
  como el síntoma clásico de URL de conector sin el path del endpoint
  (falta el `/mcp`). Conclusión: el OAuth cerró bien; el fallo es 100 %
  el path del endpoint.

**Corrección necesaria (NO desplegada — espera autorización de Bodhify/Juan):**
1. **Recomendada (servidor, riesgo mínimo):** que el Worker atienda el
   transporte MCP también en la raíz — en `src/worker.ts`, tratar
   `path === "/"` igual que `path === "/mcp"` para POST (y el 405 para
   GET/DELETE). La validación del token (`src/auth.ts`) verifica
   iss/aud/exp/jti del JWT, NO el path de la petición: el mismo token
   sirve en ambas rutas sin tocar el OAuth. Efecto: el conector que
   Marice YA tiene creado conecta con solo pulsar «Reconnect», sin que
   ella reconfigure nada, y cualquier cliente futuro que teclee la raíz
   funciona igual. Nada existente se rompe: hoy la raíz solo devuelve 404.
2. Alternativa sin código: que Marice borre el conector y lo añada con
   `https://mcp.carriersfy.ai/mcp`. Funciona, pero le pide a ella OTRO
   ciclo de pasos — justo lo que se quiere evitar.
3. Higiene documental: toda instrucción futura de conexión debe dar la
   URL completa `https://mcp.carriersfy.ai/mcp` (es la que ya anuncia
   `server.json` y la que usó la revisión del Directory).

**Deuda menor del diagnóstico:** la sesión de diagnóstico usada para esta
prueba se revocó al terminar (HTTP 200 en `/oauth/revoke`); el refresh
token de esa corrida no quedó guardado para revocarlo (expira solo en
30 días; cuenta del piloto, solo lectura — mismo caso ya anotado de la
primera simulación).

---

## Arreglo DESPLEGADO — la raíz también sirve el transporte MCP (2026-12-09 ~15:57 EST)

**Autorización:** Juan, 2026-12-09 15:53 EST («Sí, despliega el arreglo
ahora»), sobre la opción 1 recomendada por el diagnóstico.

**Cambio:** en `src/worker.ts`, la condición del transporte MCP pasó de
`path === "/mcp"` a `path === "/mcp" || path === "/"` (con comentario que
documenta el incidente). POST se atiende en ambas rutas; GET/DELETE en
`/` → 405, igual que en `/mcp`. Sin tocar OAuth ni la validación del
token. `tsc --noEmit` limpio.

**Despliegue:** Worker `carriersfy-mcp`, versión
**`fb23907a-a656-4c64-bf08-25e25365a722`** (ruta del proyecto:
`wrangler deploy` con el token «Bodhify Workers Deploy» vía sustituto
del conector, cuenta `9ecc6311c37b7223f8fa49b36f61bf28`).

**Verificación completa contra producción, patrón real de Claude contra
la RAÍZ** (flujo OAuth fresco con el cliente `carlos-brazil-signs` y la
clave nueva del piloto; 16/16 pasos):
authorize → 200 login → login aceptado → consentimiento → 302 con código
al callback de Claude → canje PKCE → token con claims
`sub=carlos-brazil-signs`, `cfsif:tenant=brazil-signs`,
`cfsif:location=AKvq7W5VLWwZ6AKIcQcM` → **`POST /` initialize (pv
2025-03-26) → 200 `text/event-stream`** (server `carriersfy-mcp`) →
**`POST /` notifications/initialized → 202** → **`POST /` tools/list →
200 con las 7 herramientas** → **`POST /` tools/call
`list_recent_conversations` → datos EN VIVO de Brazil Signs
(`dataSource: "live"`)** → `GET /` → 405 · `DELETE /` → 405 ·
`POST /` sin token → 401 con `WWW-Authenticate` correcto.
**Regresión:** `POST /mcp` initialize y tools/list → 200 igual que
antes; `/health` con `brazil-signs: "live"`. Sesión de prueba revocada
(HTTP 200).

**Estado para Marice:** su conector YA creado (con la URL raíz) queda
válido tal cual: **solo tiene que pulsar «Reconnect»** en Claude. Sin
borrar ni re-añadir el conector, sin volver a teclear la clave (el flujo
OAuth ya cerró de su lado; si Claude le pidiera entrar de nuevo, la
clave vigente es la nueva de las ~15:30).
