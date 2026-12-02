# MCP de Carriersfy SI Factory — servidor (Fase 1 completa en local)

Servidor MCP remoto (Streamable HTTP) **+ servidor de autorización OAuth 2.1
en el mismo proceso** (ruta B1 aprobada: un solo motor, el backend de la
casa). **Un solo servidor para todos los clientes**: cada cliente se conecta
con su OAuth y el servidor deriva su tenant (su ubicación) **del claim
firmado `cfsif:tenant` del access token, nunca de parámetros**. Diseño en
[`../DISENO.md`](../DISENO.md); estado de la fase en [`../FASE-1.md`](../FASE-1.md).

**Estado:** Fase 1 construida y probada en local — OAuth 2.1 real (DCR,
PKCE S256, refresh rotativo con detección de reutilización, revocación),
las 7 tools de solo lectura con enforcement de scopes, adaptador real de la
API de HighLevel listo para el tenant cero, y pruebas de aislamiento
**T5–T8 superadas** (18/18 + unitarias). **Puerto a Cloudflare Workers
hecho y probado** (`src/worker.ts`, Worker «carriersfy-mcp»): humo 8/8 y
aislamiento 18/18 también sobre workerd, con firma WebCrypto.
**Desplegado en producción el 2026-12-01** en https://mcp.carriersfy.ai,
con el almacén OAuth compartido en un Durable Object global y el flujo
OAuth completo verificado contra la URL pública (ver
`deploy/RUNBOOK.md`).

## Tools implementadas (solo lectura)

| Tool | Scope | Fuente | Qué devuelve |
|---|---|---|---|
| `get_employee_status` | `operation:read` | Casa | Estado del Empleado Digital: activo/pausado, canales, última actividad, alertas |
| `get_minutes_usage` | `operation:read` | Casa | Minutos del ciclo: usados, límite del plan, % y proyección |
| `list_recent_leads` | `operation:read` | HighLevel en vivo | Leads recientes (nombre, fecha, canal, estado) |
| `list_recent_conversations` | `operation:read` | HighLevel en vivo | Conversaciones recientes con resumen y quién respondió |
| `list_appointments` | `operation:read` | HighLevel en vivo | Citas de hoy / próximos 7 / próximos 30 días |
| `get_deployment_status` | `factory:read` | Casa | Etapa de la fábrica (de 8) y qué falta para avanzar |
| `get_activation_checklist` | `factory:read` | Casa | Checklist de activación: completo/pendiente y dueño de cada pendiente |

La envoltura de cada respuesta declara su fuente real: `live` (API de
HighLevel), `house-store` (almacén de la casa) o `sample` (ejemplo, cuando
el tenant no tiene token de ubicación). Las 3 tools de acción del MVP
(`book_appointment`, `request_reactivation`, `generate_report`) son de la
**Fase 2** y **no** están implementadas.

## Arranque local

```bash
cd server
npm install
cp .env.example .env   # valores FICTICIOS de ejemplo, solo para tu máquina
npm start              # http://localhost:3000/mcp · GET /health para comprobar
```

Pruebas:

```bash
npm run smoke          # humo original del andamiaje (vía tokens de desarrollo, solo local)
npm run test:jwt       # verificador JWT: válido/expirado/aud/iss/firma (6/6)
npm run test:ghl       # adaptador HighLevel contra stub con formas reales de la API (9/9)
npm run test:isolation # T5–T8 completas: levanta sus servidores y corre el flujo OAuth (18/18)
```

La evidencia está en [`PRUEBA-LOCAL.md`](PRUEBA-LOCAL.md).

## Cómo funciona el tenant (lo importante)

1. El cliente de IA descubre el servidor (RFC 9728), se registra (DCR,
   RFC 7591) y abre el flujo de autorización.
2. El usuario inicia sesión y en el **consentimiento elige SU ubicación**
   entre las ligadas a su identidad (`src/oauth/server.ts`). Esa elección
   queda fijada en los claims firmados `cfsif:tenant` / `cfsif:location`.
3. Cada petición MCP valida el JWT (firma RS256 contra JWKS propio, iss,
   aud, exp, jti no revocado) en `src/auth.ts` → `TenantContext`. El
   contrato es el mismo del andamiaje: token entra, contexto sale.
4. Se crea una instancia de `McpServer` con las tools **cerradas sobre ese
   tenant** y **filtradas por scope** (`src/tools/register.ts`): sin el
   scope, la tool ni siquiera existe para ese token.
5. Las tools leen de `HybridDataProvider` (`src/data/ghl-provider.ts`):
   CRM en vivo de HighLevel con el token de ubicación del tenant (que
   custodia el backend de la Connector Platform; el token de HighLevel
   **nunca** sale hacia el cliente de IA) + almacén de la casa para lo que
   HighLevel no sabe (destino: tablas `mcp_*` de Supabase, `db/schema.sql`).
6. Cada llamada deja su fila de auditoría (stdout + JSONL si
   `MCP_AUDIT_LOG_FILE` está definido; destino: `mcp_audit_log`).

La vía de tokens opacos de desarrollo del andamiaje (`MCP_DEV_TOKENS`)
sobrevive solo como atajo local para la prueba de humo: **no se define en
producción** y el JWT es la única vía real.

## Estructura

```
server/
├── src/
│   ├── index.ts            # HTTP + transporte MCP (sin estado) + montaje OAuth
│   ├── config.ts           # variables de entorno (issuer, claves, identidades, GHL)
│   ├── auth.ts             # token JWT -> TenantContext (la regla de oro)
│   ├── oauth/
│   │   ├── jwt.ts          # RS256: firma y verificación con node:crypto
│   │   ├── store.ts        # almacén OAuth (interfaz + memoria; destino: Supabase)
│   │   └── server.ts       # AS OAuth 2.1: metadata, DCR, authorize, token, revoke, JWKS
│   ├── tools/register.ts   # las 7 tools de solo lectura + enforcement de scopes
│   └── data/
│       ├── provider.ts     # interfaz DataProvider + etiquetas de fuente
│       ├── ghl-provider.ts # adaptador real HighLevel + proveedor híbrido
│       ├── house-store.ts  # almacén de la casa (interfaz + memoria; destino: Supabase)
│       ├── sample-provider.ts
│       └── fixtures.ts     # datos de EJEMPLO de los dos tenants de prueba
├── db/
│   ├── schema.sql          # datos de la casa + tablas OAuth (Supabase, RLS sin políticas públicas)
│   └── seed-tenant-zero.sql
├── scripts/
│   ├── smoke-test.sh       # prueba de humo original (curl, tokens dev)
│   ├── test-jwt.ts         # unitaria del verificador JWT
│   ├── test-ghl-adapter.ts # adaptador GHL contra stub con formas reales
│   └── isolation-tests.mjs # suite T5–T8 (flujo OAuth completo, 2 tenants)
├── deploy/RUNBOOK.md       # despliegue en mcp.carriersfy.ai: estado y paso exacto que falta
├── PRUEBA-LOCAL.md         # evidencia de todas las pruebas locales
└── .env.example            # plantilla de entorno (sin secretos reales)
```
