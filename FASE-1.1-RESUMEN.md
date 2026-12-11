# Fase 1.1 — Paginación por cursor + totales (RESUMEN)

Implementada el 2026-12-11 por orden de Juan («esto hay que atacarlo», hueco #1
de la auditoría del video de @berninimosaas). Diseño de referencia: DISENO.md §10.
**Estado: ✅ EN PRODUCCIÓN desde el 2026-12-11** (orden de Juan 08:31 EST):
fusionada la divergencia, corregida la suite de aislamiento (25/25 en Node
y Worker), push a `main` (commit `6f388771`), Worker `0c1bf8f5` desplegado
y verificación en vivo con tenant cero y Brazil Signs en verde — incluida
la corrección de tres formas de la API real que el stub no reproducía
(filtro `range` en leads, `startAfterDate` en conversaciones, epoch ms en
citas). Reporte completo: `REPORTE-PRODUCCION-FASE-1.1.md`.

## Qué cambió, por tool

La forma histórica NO cambia: `data` sigue siendo el arreglo de registros.
La paginación viaja en un campo NUEVO y hermano, `page`, en la envoltura:
`{ returned, total, nextCursor, hasMore }`. Los clientes ya conectados
(Marice, en producción) no se rompen: quien ignora `page` ve lo mismo de antes.

### `list_recent_leads`
- Nuevo parámetro opcional `cursor` (además de `limit` 1–50 y `days`).
- En vivo (HighLevel): pagina con `searchAfter` de `POST /contacts/search`
  (valores del sort del último registro: `[dateAddedMs, id]`).
- `total`: el `total` REAL que devuelve la búsqueda de contactos.
- Respaldo clásico (GET /contacts/?limit=100, solo si la búsqueda falla):
  no pagina ni da total → `total: null`, `nextCursor: null`, declarado.

### `list_recent_conversations`
- Nuevo parámetro opcional `cursor`.
- En vivo: pagina con `startAfterId` de `GET /conversations/search`.
- Sin `onlyWaiting`: `total` = el de la API **si la respuesta lo trae**
  (la forma capturada en vivo el 2026-12-01 no lo traía: en ese caso
  `total: null`, no disponible — no se estima).
- Con `onlyWaiting: true`: el filtro es de este lado, así que se recorren
  páginas del flujo completo hasta llenar el `limit` (tope de seguridad:
  5 páginas por llamada; el cursor permite seguir en otra llamada) y
  `total: null` — la API contaría también las ya respondidas y dar un
  número sería falso.

### `list_appointments`
- Nuevos parámetros opcionales `limit` (1–200, default 100) y `cursor`.
  Antes no tenía ni límite: traía todo el rango.
- La API de calendarios no pagina: se sigue trayendo el rango completo y
  se corta aquí por desplazamiento. `total` = conteo REAL del rango.

### Reglas generales
- Cursor opaco (base64url, versionado, atado a su tool). Un cursor corrupto
  o de otra lista se RECHAZA con error claro; nunca cae en silencio a la
  primera página.
- Tenant real registrado pero aún sin token: listas vacías con
  `total: null` (no disponible) — no un 0 inventado ni datos de otro tenant.
- Proveedor de ejemplo (fixtures): misma semántica; su `total` es el conteo
  real del conjunto filtrado, que vive completo en memoria.

## Archivos
- `server/src/data/pagination.ts` (nuevo): códec y validación de cursores.
- `server/src/data/provider.ts`: tipo `ListPage<T>` y firmas con cursor/limit.
- `server/src/data/ghl-provider.ts`: searchAfter / startAfterId / totales.
- `server/src/data/sample-provider.ts`: paginación por desplazamiento.
- `server/src/tools/register.ts`: parámetro `cursor` (+ `limit` en citas),
  envoltura `page`, descripciones actualizadas.
- `server/scripts/test-pagination.ts` (nuevo) + `test-ghl-adapter.ts`
  extendido (stub que pagina de verdad y devuelve totales).

## Pruebas (resultados reales, 2026-12-11)
- `npx tsc --noEmit` — sin errores.
- `npm run test:pagination` — 7/7 ✅ (recorrido completo de páginas sin
  repetir, totales constantes, cursores inválidos/cruzados rechazados,
  tenant sin token honesto).
- `npm run test:ghl` — 18/18 ✅ (incluye paginación searchAfter y
  startAfterId contra el stub con las formas reales de la API).
- `npm run test:jwt` — 6/6 ✅.
- `npm run test:isolation` — ❌ PREEXISTENTE, no causado por esta fase:
  la suite muere en «DCR falló: 404» antes de llamar ninguna tool, y falla
  IDÉNTICO con los cambios de la Fase 1.1 apartados (stash) sobre el HEAD
  local. La causa vive en el enrutado OAuth de `src/index.ts`, archivo de
  la divergencia con el remoto (ver abajo). Hay que resolverla con la
  fusión, no con esta fase.

## Qué falta para desplegar (NO hecho, a propósito)
1. **Fusionar la divergencia**: el remoto avanzó y hay conflicto en
   `server/src/config.ts`, `server/src/index.ts` y `server/src/worker.ts`;
   además cuelgan los commits locales previos 137d542 + 863a743. La Fase
   1.1 no toca ninguno de esos tres archivos, así que debería entrar limpia
   tras la fusión — pero la fusión y el push son un paso aparte, con su
   propia verificación.
2. Resolver el fallo preexistente de la suite de aislamiento (DCR 404) y
   correrla en verde contra Node y Worker antes de desplegar.
3. Desplegar el Worker y verificar en vivo con el tenant cero y con el
   piloto de Brazil Signs que `page.total`/`nextCursor` llegan bien desde
   Claude (la verificación de cara al cliente se hace en destino, como
   siempre).
