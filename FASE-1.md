# MCP de Carriersfy SI Factory — FASE 1: registro de cierre

**Fecha:** 2026-12-01 (noche, EST) · **Ruta aprobada por Juan:** 18:17 EST —
**B1** el OAuth se emite desde el mismo backend de la Connector Platform
(un solo motor) · **B2** el MCP vivirá en `mcp.carriersfy.ai`.
**Base:** `DISENO.md` (diseño cerrado) · **Evidencia:** `server/PRUEBA-LOCAL.md`.

## Estado en una línea

**Fase 1 CONSTRUIDA y PROBADA en local: OAuth 2.1 real + 7 tools de solo
lectura con scopes + adaptador vivo de HighLevel para el tenant cero +
aislamiento T5–T8 superado (18/18).** El despliegue en
`mcp.carriersfy.ai` queda **listo para ejecutar y bloqueado solo por la
credencial de Cloudflare** (paso exacto abajo). Sin clientes reales
tocados (Brazil Signs intacto), sin tools de escritura, sin credenciales
en archivos versionados.

## Qué quedó implementado

| Pieza | Dónde | Nota |
|---|---|---|
| Servidor de autorización OAuth 2.1 en el MISMO proceso que el MCP (B1) | `server/src/oauth/` | Metadata RFC 8414/9728, JWKS, DCR (RFC 7591), authorize con **PKCE S256 obligatorio**, refresh rotativo con revocación de familia ante reutilización, revoke (RFC 7009) |
| Login → **consentimiento con elección de ubicación** | `src/oauth/server.ts` | El usuario elige SU ubicación entre las ligadas a su identidad; la elección queda en claims firmados |
| Claims `cfsif:tenant` / `cfsif:location` / `cfsif:role` | `src/oauth/jwt.ts` | RS256 con `node:crypto`; clave efímera de dev si no hay env |
| `resolveTenant()` sobre JWT (mismo contrato del andamiaje) | `src/auth.ts` | La vía de tokens de desarrollo queda solo como atajo local (`MCP_DEV_TOKENS`), prohibida en producción |
| Enforcement de scopes por tool | `src/tools/register.ts` | Sin el scope, la tool no existe para ese token |
| Adaptador real HighLevel (API v2) — leads, conversaciones, citas | `src/data/ghl-provider.ts` | Token de ubicación por env; el token de HighLevel nunca sale al cliente de IA; cada respuesta declara su fuente (`live`/`house-store`/`sample`) |
| Almacén de la casa tras interfaz | `src/data/house-store.ts` | Hoy en memoria con la semilla del tenant cero; destino: tablas `mcp_*` |
| Esquema propio ampliado | `server/db/schema.sql` | + `oauth_clients`, `oauth_authorization_codes`, `oauth_refresh_tokens` (hashes, RLS sin políticas públicas) |
| Semilla del tenant cero | `server/db/seed-tenant-zero.sql` | Tenant `cfsif`, ubicación `UXymvK0RPNvxAukFreXr`, etapa 7 |
| Suite de pruebas | `server/scripts/` | `test:jwt` 6/6 · `test:ghl` 9/9 · `test:isolation` 18/18 · `smoke` 8/8 (regresión) |
| Runbook de despliegue | `server/deploy/RUNBOOK.md` | Incluye env de producción y verificación post-despliegue |

## Resultado de las pruebas de aislamiento (compuerta del diseño)

- **T5 — Barrido cruzado ✅**: 21 marcadores de datos de un tenant y 28 del
  otro; ninguno aparece en las respuestas del contrario.
- **T6 — Suplantación ✅**: firma alterada, clave ajena con claims
  perfectos, expirado, ausente y basura → 401. Extra verificado: reutilizar
  un refresh token revoca la familia completa.
- **T7 — Scopes ✅**: token solo `factory:read` ve solo las 2 tools de
  fábrica; no existe ninguna tool de escritura/borrado/dinero.
- **T8 — Auditoría ✅**: una fila por llamada, con tenant e identidad
  correctos (14/14).

**La compuerta queda abierta EN LOCAL.** El piloto externo sigue
prohibido: requiere la aprobación de Juan con este resultado en la mano
**y** la verificación del despliegue desde fuera (RUNBOOK §verificación).

## `mcp.carriersfy.ai`: ¿quedó vivo?

**No — y el paso que falta es uno solo y está identificado:**

> El token de Cloudflare guardado («Bodhify Pages Deploy») tiene un único
> permiso — *Account → Cloudflare Pages → Edit*. No puede crear el
> registro DNS de `mcp` ni desplegar Workers (consta en la ficha del
> conector `custom.cloudflare`). 

**Para desbloquear (una de dos):**
- **Vía A:** guardar en la bóveda un token de Cloudflare con
  `Zone → DNS → Edit` (zona carriersfy.ai) + `Account → Workers Scripts → Edit`
  si el runtime es Workers → Bodhify despliega de principio a fin.
- **Vía B:** Juan crea el registro DNS de `mcp.carriersfy.ai` en su panel
  de Cloudflare apuntando al hosting del backend (y, si es Workers, corre
  el primer deploy desde su Mac).

Decisión asociada: **runtime del backend** — preferencia del diseño (D5):
donde ya viva el backend de la Connector Platform (Node tal cual). La vía
Workers exige portar el transporte del SDK a WebCrypto/Web Standards
(queda un `deploy/wrangler.toml` de referencia, marcado como no operativo).

## Credenciales y decisiones pendientes (mapeo a §9 del diseño)

| Bloqueo del diseño | Estado tras la Fase 1 |
|---|---|
| **B1** Dónde vive el AS OAuth | ✅ RESUELTO por decisión de Juan: mismo motor/backend. Implementado en el mismo proyecto; al desplegar, comparte proceso con el backend de la Connector Platform |
| **B2** Dominio | ✅ RESUELTO: `mcp.carriersfy.ai`. Falta solo el DNS (credencial de arriba) |
| **B3** Quién custodia el token de ubicación | ⏳ La arquitectura ya lo asume (el adaptador lo lee de `GHL_TENANT_ZERO_ACCESS_TOKEN` y jamás lo expone). **Pendiente entregar esa credencial al servidor**: el token de ubicación de la Connector Platform o un PIT de solo lectura de `UXymvK0RPNvxAukFreXr`. El CLI de GHL de la casa autentica vía sesión interactiva (authd) y NO sirve como credencial de un servidor desplegado — declarado, no inventado. Sin la variable, el tenant cero responde datos de la casa + ejemplo **declarados como tales** en cada respuesta |
| **B4** Brazil Signs en el piloto | ⏳ Sin tocar, como manda la regla. El piloto arranca con el tenant cero; Brazil Signs solo con el sí expreso de Juan |
| **B5** `get_minutes_usage` en vivo | ⏳ Sigue dependiendo del medidor de minutos del paso 12 de la Fábrica; la tool sirve hoy del almacén de la casa (semilla declarada) |
| Proyecto Supabase del MCP | ⏳ **Sin asignar** (no se usó lightoflife-app ni digital-business-id-prod). Migración lista (`db/schema.sql`); almacenes tras interfaces para enchufarla sin tocar las tools |
| Identidades OAuth de producción | ⏳ Hoy el login lo resuelven usuarios por env (`OAUTH_DEV_USERS`); el paso final es que la sesión la aporte la Connector Platform (mismo motor). Las contraseñas de producción van como secretos del hosting, nunca en el repo |
| Par de claves RS256 de producción | ⏳ Se genera una vez y se guarda en la bóveda (comando en el RUNBOOK); en local se usa clave efímera declarada |

## Siguiente paso recomendado

1. Juan decide la vía de Cloudflare (A o B) y el runtime → despliegue +
   verificación externa (401 sin token, descubrimiento, flujo completo).
2. Entregar `GHL_TENANT_ZERO_ACCESS_TOKEN` al entorno del servidor →
   tenant cero 100 % en vivo (leads/conversaciones/citas).
3. Asignar el proyecto Supabase de la casa → aplicar `db/schema.sql` +
   semilla y cambiar los almacenes de memoria por la base.
4. Con eso verificado: pedir a Juan la aprobación del piloto (tenant cero)
   con T5–T8 en la mano.
