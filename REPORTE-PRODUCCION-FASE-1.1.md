# REPORTE — Fase 1.1 del MCP de Carriersfy EN PRODUCCIÓN

**Fecha:** 2026-12-11 · **Orden:** Juan, 08:31 EST («ESTO ES PRIORIDAD,
EJECÚTALO») · **Servidor:** https://mcp.carriersfy.ai/mcp (Worker
`carriersfy-mcp`)

**Posicionamiento que esta herramienta sostiene** (frase exacta de Juan):

> «Expertos en desarrollo de plataformas Analítica con nuestros MCP junto
> con los Empleados Digitales»

---

## A. Qué quedó listo y desplegado

**La Fase 1.1 está EN PRODUCCIÓN y verificada en vivo.** Las tres
herramientas de lista del conector — `list_recent_leads`,
`list_recent_conversations` y `list_appointments` — ahora recorren el
historial COMPLETO del negocio del cliente: aceptan `cursor` y devuelven,
junto a los datos de siempre, un bloque `page` con
`{returned, total, nextCursor, hasMore}`. La forma histórica de la
respuesta no cambió: quien ya estaba conectado (Marice) no se rompe.

- **Versión del Worker en producción:** `0c1bf8f5-0596-4596-8506-d4c5ab7e6852`
  (despliegue con `wrangler deploy`, la ruta habitual del repo).
- **Código en GitHub:** repo `carriersfy-mcp`, rama `main` en el commit
  **`6f388771a98d30651c8994036334c3a8e70d59ab`** (árbol
  `5fdf0c3582d4…`, idéntico byte a byte al árbol local verificado).
  Cadena del día: `a4f3bc0c` (fusión + Fase 1.1 + arreglo de la suite de
  aislamiento) → `6f388771` (correcciones contra la API real).

### La fusión de la divergencia (bloqueo 1) — resuelta SIN conflictos

El remoto había reescrito su historial (5 commits) y el local tenía 4
commits sin subir (`137d542`, `863a743`, `dbb5dba`, `38e0098`). Se
reconstruyó el remoto por la API de GitHub (la salida SSH de esta máquina
sigue cortada) y se compararon los árboles:

- La base común es exacta: el árbol del commit remoto `dbe4533` es
  **byte-idéntico** al del commit local `270410a`.
- Tras esa base, **el remoto no tocó ni una línea de código**: solo añadió
  3 archivos de distribución (`glama.json`, `gemini-extension.json`,
  `GEMINI.md`).
- Los 3 archivos «divergentes» (`server/src/config.ts`,
  `server/src/index.ts`, `server/src/worker.ts`) divergían solo porque la
  línea local avanzó sobre ellos (multi-tenant, cierre del DCR, transporte
  en la raíz): no había trabajo remoto que pisar.

Resultado: fusión limpia que conserva el 100 % de ambos lados, subida por
la Git Data API con el conector seguro de la casa, sin forzar nada, con
cada blob verificado por SHA contra el árbol local.

### El «DCR falló: 404» (bloqueo 2) — la causa no era el servidor

La suite de aislamiento nació cuando el registro de clientes (DCR) era
abierto. El 2026-12-08 Juan ordenó CERRARLO (auditoría OAuth/DCR) y el
servidor quedó correcto: sin el token de administración de la casa,
`/oauth/register` responde 404/401 a propósito. La suite seguía llamando
sin credencial y moría ahí. **Arreglo en la suite, no en el servidor:**
ahora configura el token de administración de prueba, lo presenta en las
altas, y además verifica la cara de seguridad (sin token → 401; token
erróneo → 401). La postura de producción no se tocó.

### Regresión completa (condición para desplegar) — TODO EN VERDE

| Suite | Resultado |
|---|---|
| `tsc --noEmit` | sin errores |
| `test:pagination` | 7/7 ✅ |
| `test:ghl` | 18/18 ✅ |
| `test:jwt` | 6/6 ✅ |
| `test:isolation` (Node) | **25/25** ✅ |
| `test:isolation:worker` (workerd) | **25/25** ✅ |

---

## B. Evidencia de la verificación EN VIVO

Flujo OAuth completo contra producción (alta administrativa → PKCE →
token → llamadas MCP), con el tenant cero (la casa) y con el tenant del
piloto Brazil Signs. Los clientes de prueba se dieron de baja y los
tokens se revocaron al terminar.

| Tenant | Tool | Total real | Pág. 1 → Pág. 2 | Solape |
|---|---|---|---|---|
| Casa (cfsif) | `list_recent_leads` (90 días) | **626** | 5 → 5, cursor avanza | **0** |
| Casa (cfsif) | `list_recent_conversations` | **289** | 5 → 5, cursor avanza | **0** |
| Casa (cfsif) | `list_recent_conversations` (solo en espera) | no disponible (declarado) | 1 → 3, cursor avanza | **0** |
| Brazil Signs | `list_recent_leads` (90 días) | **669** | 5 → 5, cursor avanza | **0** |
| Brazil Signs | `list_recent_conversations` | **786** | 5 → 5, cursor avanza | **0** |
| Brazil Signs | `list_recent_conversations` (solo en espera) | no disponible (declarado) | 5 → 5, cursor avanza | **0** |
| Ambos | `list_appointments` (hoy / 30 días) | **0** (sin citas en el rango) | envoltura `page` correcta | — |

**Contraste independiente:** los totales de Brazil Signs (669 leads y 786
conversaciones) coinciden EXACTOS con la lectura directa de la API de
HighLevel hecha por fuera del MCP el mismo día.

### Lo que la verificación en vivo cazó (y se corrigió antes de cerrar)

El primer despliegue del día pasó toda la regresión local, pero la
verificación contra la API REAL destapó tres formas que el stub de
pruebas no reproducía. Se corrigieron, se re-corrió la regresión
completa, se redesplegó y se re-verificó (los números de arriba son del
despliegue final):

1. **Leads:** el filtro de fecha de `/contacts/search` usaba el operador
   `">="`, que la API rechaza con 422 → la llamada caía SIEMPRE al
   respaldo clásico (sin total ni cursor). Forma real: operador `range`
   con `value {gte, lte}` en epoch ms.
2. **Conversaciones:** la API **ignora** el parámetro `startAfterId` (la
   página 2 era la página 1 repetida). Pagina con `startAfterDate`
   (la fecha del último mensaje); el cursor ahora lleva esa fecha.
3. **Citas:** `/calendars/events` exige `startTime`/`endTime` en epoch
   ms; con fechas ISO daba 422 — **esta tool devolvía error contra la
   API real desde antes de la Fase 1.1** (el stub la daba por buena). Ya
   responde con su envoltura y su `page` correctos.

El stub de `test:ghl` ahora reproduce las tres formas reales, incluidos
los 422, para que ninguna de las tres vuelva a colarse.

**Límite honesto conocido:** la paginación de conversaciones depende de
la fecha del último mensaje (resolución de milisegundos); si dos
conversaciones compartieran el mismo milisegundo exacto en el borde de
una página, la API no ofrece desempate. Es el mecanismo que la API de
HighLevel soporta; queda anotado, no escondido.

---

## C. Cómo lo vamos a usar

**En lenguaje simple:** hasta ayer, cuando un cliente le preguntaba a su
Claude por su negocio, el conector solo podía mostrarle la primera
pantalla: los últimos 10 o 50 registros, sin decirle cuántos había en
total. Era como entregarle la primera página de un libro y decirle que
eso era el libro. Desde hoy, su Claude puede **recorrer el historial
entero, página por página, sabiendo el total real en todo momento**.

**Lo que un cliente puede preguntar ahora desde su propio Claude:**

- «¿Cuántos leads me trajo mi Empleada en los últimos 90 días?»
  → el total real (hoy, en Brazil Signs: **669**), no una muestra.
- «Muéstrame TODAS las conversaciones que siguen esperando respuesta»
  → la lista completa, recorriendo páginas hasta agotarlas.
- «¿Qué citas tengo en los próximos 30 días?» → con el conteo real del
  rango (y la tool de citas, que contra la API real devolvía error,
  funciona por primera vez).

**Qué cambia para Marice / Brazil Signs:** nada se le rompe (su conector
sigue respondiendo igual) y todo se le amplía: su consulta emblemática
del 2026-12-09 («¿quién está esperando?») ya no se corta en la primera
pantalla — puede pedir el recorrido completo de sus 786 conversaciones
con el total a la vista. Es la diferencia entre «una vista» y **su
plataforma analítica**: la frase de posicionamiento deja de apoyarse en
una consulta corta y pasa a apoyarse en el historial entero de su
negocio, consultado desde SU herramienta, no desde un panel nuestro.

**Qué cambia para la venta del producto sellado (Empleado Digital +
MCP):** el hueco n.º 1 de la auditoría del video de @berninimosaas
(«sin paginación ni totales no hay plataforma analítica, hay listas
cortas») queda CERRADO con evidencia en vivo. La frase «Expertos en
desarrollo de plataformas Analítica con nuestros MCP junto con los
Empleados Digitales» gana su primera pieza dura del lado «MCP»: totales
reales y recorrido completo, demostrados con el negocio real de la
primera clienta que paga. Sigue usándose en público solo con su prueba
al lado (el caso Brazil Signs), como manda la regla de la casa.

**Uso inmediato sugerido (no ejecutado, espera a Juan):** la práctica
«Tu primera vista» con Marice — armar con ella, en su Claude, su primera
vista completa (esperando respuesta + totales de la semana) usando la
paginación nueva; es el paso 5 de la estrategia de la auditoría y el que
convierte esta capacidad en servicio vendible.

---

## D. Qué falta todavía (pendiente, NO vendido como hecho)

- **Fase 2 del conector — herramientas que ACTÚAN** (reservar una cita,
  generar un reporte, mover un lead): diseñada, **no construida**. Hoy el
  conector sigue siendo de solo lectura, y así se declara en todas sus
  superficies.
- **Panel de Operación:** sigue siendo una vista con corte manual; su
  futuro honesto es la vista que se arme CON el cliente sobre este
  conector (práctica «Tu primera vista»), no un dashboard fijo prometido.
- **Analítica de uso del conector** (qué consulta cada cliente, qué
  falla por falta de superficie): es el paso 2 de la estrategia; sin ese
  dato, los agregados/resúmenes nuevos se ordenarían a ciegas.
- **Estantes de distribución:** Glama sigue «Unhealthy» hasta que Juan
  teclee la clave demo en el Test Profile (paso solo-suyo, vía acordada)
  y ChatGPT sigue en revisión de identidad. La frase pública completa
  espera también a esos dos cierres, según la condición de la auditoría.
- **«Expertos» exige repetición:** hoy el n sigue siendo 1 clienta
  conectada. Esta fase cierra el hueco técnico n.º 1; el hueco de
  repetición se cierra conectando más clientes y midiendo su uso.

---

*Ejecución y verificación: Bodhify, 2026-12-11. Evidencia cruda de la
verificación en vivo: respuestas reales de las herramientas (bloques
`page`, totales y solapes) reproducidas en la tabla de la sección B;
totales contrastados contra la API de HighLevel por vía directa.*
