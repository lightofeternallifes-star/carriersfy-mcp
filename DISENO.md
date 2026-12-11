# MCP de Carriersfy SI Factory — Diseño cerrado (Fase 0) y arranque de Fase 1

**Fecha:** 2026-12-01 · **Base:** `MCP-Carriersfy-Preparacion.md` (auditoría + boceto, aprobado por Juan Gudino el 2026-12-01).
**Estado:** Fase 0 CERRADA con este documento. Arranque de Fase 1 construido: andamiaje funcional en `server/` con las tools de solo lectura contra datos de ejemplo (ver §8). Nada publicado ni desplegado; todo corre en local.

> **La frase que gobierna todo el diseño:** UN SOLO servidor MCP de Carriersfy SI Factory, multi-tenant. Cada cliente se conecta con su OAuth y ve únicamente lo suyo, porque la ubicación/tenant se deriva **siempre del token, nunca de parámetros**.

---

## 0. Decisiones de la Fase 0

| # | Decisión | Detalle |
|---|---|---|
| D1 | **Stack: TypeScript + SDK oficial de MCP** | `@modelcontextprotocol/sdk` (v1.32.2 en el andamiaje) sobre Node, transporte Streamable HTTP, esquemas Zod. Justificación: es el SDK de referencia del protocolo — el que usan la mayoría de los servidores públicos auditados en la Parte 1 —; valida los parámetros con `additionalProperties: false` (visible en la evidencia de `tools/list`); y es el mismo lenguaje del resto de la casa web/Cloudflare, así que el servidor corre hoy en Node y mañana en Workers sin reescribir. La alternativa (Python + FastMCP) es sólida, pero partiría el stack en dos lenguajes sin ventaja compensatoria. |
| D2 | **Conteo fino del MVP: son 10 tools, no 9** | El boceto aprobado dice «el MVP son 9» pero marca **[MVP]** en 10 tools y su propia suma («5 de consulta, 3 de acción y 2 de fábrica») da 10. Se congela así: **MVP = 10 tools** — 7 de solo lectura (Fase 1) y 3 de acción (Fase 2). Lista cerrada en §1. |
| D3 | **Orden interno del MVP: primero solo lectura** | La Fase 1 implementa las 7 de consulta/fábrica. Las 3 de acción (`book_appointment`, `request_reactivation`, `generate_report`) quedan diseñadas aquí pero se construyen en la Fase 2, con confirmaciones y las pruebas de aislamiento completas (§5). |
| D4 | **Transporte sin estado, tenant por petición** | Cada POST `/mcp` re-valida el token y crea la instancia de tools cerrada sobre ese tenant. No hay sesión que pueda «arrastrar» el tenant de otra conexión. |
| D5 | **Hospedaje: decisión diferida con criterio** | El andamiaje corre en Node local. El destino natural es `mcp.carriersfy.ai`; la elección final (Cloudflare Workers vs el hosting del backend del Connector Platform) se toma al cerrar la Fase 1 con el criterio del boceto: donde ya viva el backend del conector, para no operar dos infraestructuras. No bloquea el arranque. |
| D6 | **Datos del CRM no se copian** | Leads, conversaciones y citas se leen en vivo de HighLevel vía el backend del Connector Platform. En Supabase vive solo lo propio de la casa (§4). |

---

## 1. Tools del MVP — lista final cerrada

Convenciones: las descripciones van **en inglés** porque son el texto que lee el modelo en el cliente de IA (así están en el código); cada tool lleva su nota en español. **Ninguna tool acepta `tenantId`, `locationId` ni equivalente** — el tenant lo inyecta el servidor desde el token (§3). Toda respuesta lleva la envoltura `{ tenant, role, dataSource, tool, data }`.

*Scopes OAuth:* Grupo A → `operation:read` · Grupo C (vista del cliente) → `factory:read` · Grupo B → `actions:write` (Fase 2).

### Grupo A — Consulta de operación (solo lectura) — IMPLEMENTADAS en el andamiaje

#### A1. `get_employee_status`
- **Description (EN):** "Returns the current status of the authenticated business's Digital Employee: whether it is active or paused (and why), which channels are connected (voice, WhatsApp, SMS, email, web chat), its last activity time, and any open alerts. The business is determined by the access token; this tool cannot query any other business."
- **Nota (ES):** La respuesta a «¿mi empleada está trabajando?». Sin parámetros.
- **Salida (`data`):** `{ businessName, employeeName, status: "active"|"paused", pauseReason, channels: { voice, whatsapp, sms, email, webchat }, lastActivityAt, openAlerts[] }`

#### A2. `get_minutes_usage`
- **Description (EN):** "Returns the authenticated business's Digital Employee voice-minutes usage for the current billing cycle: plan name, cycle dates, minutes used, plan limit, percentage used, projected end-of-cycle minutes, and whether usage is close to the plan limit (nearLimit). The business is determined by the access token."
- **Nota (ES):** El medidor del plan (p. ej., 1.000 min en Esencial) con proyección de cierre y aviso de cercanía al corte. Sin parámetros.
- **Salida:** `{ planName, cycleStart, cycleEnd, minutesUsed, minutesLimit, percentUsed, projectedCycleEndMinutes, nearLimit }`

#### A3. `list_recent_leads`
- **Description (EN):** "Lists the most recent leads captured for the authenticated business by its Digital Employee: name, date received, channel, and status. This is the new-customer evidence the employee generates. Optional parameters: limit (1-50, default 10) and days (1-90, default 30). The business is determined by the access token."
- **Nota (ES):** La evidencia de clientes nuevos que trae el empleado, en el formato de la casa.
- **Parámetros:** `limit` (entero 1–50, def. 10) · `days` (entero 1–90, def. 30)
- **Salida:** `[ { name, receivedAt, channel, status } ]`

#### A4. `list_recent_conversations`
- **Description (EN):** "Lists recent conversations of the authenticated business with a short summary for each: contact name, channel, last message time, who answered (employee, human, or waiting), waiting time when applicable, and topic. Optional parameters: limit (1-50, default 10) and onlyWaiting (boolean, default false) to list only conversations still waiting for a reply. The business is determined by the access token."
- **Nota (ES):** Incluye quién sigue esperando respuesta — la señal del Centinela, vista por el propio cliente.
- **Parámetros:** `limit` (entero 1–50, def. 10) · `onlyWaiting` (booleano, def. false)
- **Salida:** `[ { contactName, channel, lastMessageAt, answeredBy: "employee"|"human"|"waiting", waitingMinutes, topic } ]`

#### A5. `list_appointments`
- **Description (EN):** "Lists appointments of the authenticated business for a time range: 'today', 'next_7_days' (default), or 'next_30_days'. Each appointment includes client name, service, start time, and status. The business is determined by the access token."
- **Nota (ES):** La agenda del negocio sin abrir el CRM.
- **Parámetros:** `range` (enum `today` | `next_7_days` | `next_30_days`, def. `next_7_days`)
- **Salida:** `[ { clientName, service, startsAt, status } ]`

### Grupo C — Fábrica, vista del cliente (solo lectura) — IMPLEMENTADAS en el andamiaje

#### C1. `get_deployment_status`
- **Description (EN):** "Returns which of Carriersfy's 8 factory stages (1 Design, 2 Train, 3 Integrate, 4 Test, 5 Certify, 6 Deploy, 7 Monitor, 8 Improve) the authenticated business's Digital Employee is currently in, the state of every stage, and what is still required to advance. The business is determined by the access token."
- **Nota (ES):** Transparencia de la activación: el cliente ve su etapa y qué falta.
- **Salida:** `{ currentStage, currentStageName, stages: [ { number, name, state: "done"|"current"|"pending" } ], nextRequirements[] }`

#### C2. `get_activation_checklist`
- **Description (EN):** "Returns the activation checklist of the authenticated business: each setup item (phone number, connected channels, calendar, business hours, knowledge base), whether it is complete or pending, and who owns each pending item (the client or Carriersfy). The business is determined by the access token."
- **Nota (ES):** Cada pendiente dice de quién es — se acaban los «¿y esto quién lo hace?».
- **Salida:** `[ { key, label, status: "complete"|"pending", owner: "client"|"carriersfy" } ]`

### Grupo B — Acciones (Fase 2: diseñadas, NO implementadas en esta fase)

#### B1. `book_appointment` — scope `actions:write`
- **Description (EN):** "Books an appointment on the authenticated business's calendar. Checks availability for the requested time first and returns the confirmed appointment. This action must be explicitly confirmed by the user before it executes. The business and its calendar are determined by the access token."
- **Nota (ES):** Primera acción del MVP: agendar sin abrir el CRM. Confirmación expresa obligatoria en el cliente de IA.
- **Parámetros:** `clientName` (string, requerido) · `service` (string, requerido) · `startsAt` (string ISO 8601, requerido) · `notes` (string, opcional)
- **Salida:** `{ appointmentId, clientName, service, startsAt, status: "confirmed" }`

#### B2. `request_reactivation` — scope `actions:write`
- **Description (EN):** "Requests reactivation of the authenticated business's Digital Employee, for example after a pause caused by plan limits or a disconnected channel. Creates a case with Carriersfy operations and returns the case number and estimated response time. This tool does not reactivate anything by itself and cannot change billing or plan state. The business is determined by the access token."
- **Nota (ES):** La versión «botón» de lo que hoy el cliente resuelve escribiéndonos: crea el caso, no toca el estado.
- **Parámetros:** `reason` (string, opcional) · `channel` (enum `voice|whatsapp|sms|email|webchat`, opcional)
- **Salida:** `{ caseId, createdAt, estimatedResponseTime }`

#### B3. `generate_report` — scope `actions:write`
- **Description (EN):** "Generates the authenticated business's activity report for a period ('weekly' or 'monthly') in Carriersfy's house format — leads with evidence, conversations handled, appointments, and minutes usage — and returns a link to the generated document. The business is determined by the access token."
- **Nota (ES):** El reporte de la casa, pedido en lenguaje natural.
- **Parámetros:** `period` (enum `weekly` | `monthly`, requerido)
- **Salida:** `{ reportUrl, periodStart, periodEnd, generatedAt }`

---

## 2. Arquitectura (lo decidido sobre el boceto)

Se mantiene el diagrama del boceto (cliente de IA → MCP remoto → mismo backend del Connector Platform → ubicación de HighLevel), con estas concreciones de la Fase 0:

- **Servidor único, sin estado** (D4): un proceso atiende a todos los tenants; el estado por tenant vive en las fuentes (HighLevel/Supabase), nunca en memoria del servidor.
- **Capa de datos intercambiable** (`DataProvider` en el código): hoy `SampleDataProvider` (fixtures de ejemplo, dos tenants); en la Fase 1 completa, un proveedor real que combina el backend del Connector Platform (datos del CRM en vivo) + Supabase (datos de la casa). Las tools no cambian al cambiar el proveedor.
- **Envoltura de respuesta uniforme** con `tenant`, `role` y `dataSource` (`sample` hoy, `live` en producción): el aislamiento es visible en cada respuesta y la fuente nunca se disfraza.
- **Auditoría desde el día uno:** cada llamada registra `{ at, tenant, identity, role, via, tool, result }` (hoy: log JSON del servidor; en producción: tabla `mcp_audit_log`).

---

## 3. Autenticación OAuth 2.1 — y cómo el token determina el tenant

### 3.1 Flujo (producción)
1. El cliente (dueño del negocio) añade el MCP en su Claude/ChatGPT con la URL `https://mcp.carriersfy.ai/mcp`.
2. El cliente de IA descubre nuestro *Protected Resource Metadata* (RFC 9728) y se registra como cliente OAuth (**Dynamic Client Registration**, RFC 7591) — así Claude y ChatGPT se conectan sin que medie un alta manual.
3. El cliente inicia sesión y pasa el **consentimiento**: en esa pantalla elige **su** ubicación (la sesión de HighLevel la aporta nuestra app del Marketplace, la Carriersfy Connector Platform, que ya sabe qué ubicaciones administra cada usuario) y aprueba los *scopes* de su rol (`operation:read`, `factory:read`; `actions:write` solo para el dueño).
4. El servidor de autorización emite un **access token JWT** (firma asimétrica, expiración ≤ 1 h, refresh token rotativo) con los claims de §3.2.
5. Cada llamada al MCP presenta el token; el servidor lo valida (firma contra JWKS del emisor, `exp`, `aud` = nuestro MCP) y **deriva el tenant de los claims firmados**.

### 3.2 El token ES el tenant
Claims relevantes del access token:

| Claim | Contenido |
|---|---|
| `sub` | Identidad del usuario (fila en `mcp_identities`) |
| `scope` | Scopes aprobados en el consentimiento |
| `cfsif:role` | `owner` \| `team` \| `carriersfy_ops` |
| **`cfsif:tenant`** | **El tenant_id del negocio — fijado en el consentimiento, firmado, inmutable en el token** |
| `cfsif:location` | El `ghl_location_id` correspondiente, para el canje interno contra el backend del conector |

Reglas derivadas:
- **Ningún parámetro puede cambiar el tenant.** Los esquemas de las tools ni siquiera contienen campos de tenant/ubicación (verificado en la evidencia de `tools/list`: `additionalProperties: false`).
- **El canje es interno y unidireccional:** con `cfsif:location`, nuestro backend usa el token de ubicación que custodia la Connector Platform para llamar a la API de HighLevel. El token de HighLevel **nunca** sale hacia el cliente de IA, y el token del MCP nunca se presenta a HighLevel.
- **Rol de operación Carriersfy separado:** tokens con `cfsif:role = carriersfy_ops` se emiten por una vía distinta (credenciales del equipo, nunca desde el consentimiento de un cliente) y quedan marcados en auditoría. Un token de cliente jamás puede llevar ese rol: el claim se fija al emitir, no lo pide el cliente.
- **Revocación:** revocar el refresh token en el consentimiento corta el acceso sin tocar la ubicación de HighLevel.

### 3.3 Sustituto local en el andamiaje (declarado)
El andamiaje de `server/` no incluye todavía el servidor de autorización: `resolveTenant()` acepta tokens opacos de desarrollo desde la variable de entorno `MCP_DEV_TOKENS` (mapa token → tenant, solo en la máquina local, tokens ficticios). El **contrato es el mismo** que en producción —entra un token, sale un `TenantContext`— y toda la lógica de tools/aislamiento ya depende solo de ese contrato. Construir el servidor de autorización es el primer bloque de la Fase 1 completa (§9).

---

## 4. Modelo de datos propio (Supabase)

Esquema completo y aplicable en `server/db/schema.sql`. Principio: **en Supabase vive solo lo que HighLevel no sabe**; el CRM se lee en vivo.

| Tabla | Contenido | La alimenta |
|---|---|---|
| `mcp_tenants` | Registro de tenants: ubicación de HighLevel, negocio, plan y límite de minutos | Operación Carriersfy al activar un cliente |
| `mcp_identities` | Qué identidad (sub del token) puede actuar sobre qué tenant y con qué rol | El flujo de consentimiento OAuth |
| `mcp_employee_state` | Estado del empleado: activo/pausado, canales, última actividad, alertas | Webhooks del conector + Centinela de la casa |
| `mcp_minutes_usage` | Minutos por ciclo (tenant, cycle_start) — el medidor del plan | El medidor de minutos de la Fábrica (paso 12) |
| `mcp_factory_state` | Etapa actual (1–8) y requisitos para avanzar | El tablero de despliegues de la Fábrica |
| `mcp_activation_checklist` | Ítems de activación por tenant, estado y dueño del pendiente | El proceso de activación |
| `mcp_audit_log` | Auditoría total de llamadas MCP | El propio servidor, en cada llamada |

Seguridad en la base: **RLS activado en todas las tablas y sin políticas públicas** — solo el rol de servicio del backend lee/escribe; las tablas nunca se exponen directas a clientes de IA ni a roles `anon`/`authenticated`. El filtrado por tenant lo aplica el servidor con el tenant del token, y la base es la segunda muralla, no la primera.

---

## 5. Aislamiento multi-tenant — reglas y plan de pruebas

### 5.1 Reglas (duras, sin excepción)
- **R1.** El tenant se deriva **solo** de claims firmados del access token validado (en local: del mapa de tokens de desarrollo). Nunca de parámetros, headers libres ni del cuerpo.
- **R2.** Ningún esquema de tool contiene campos de tenant/ubicación; los esquemas validan con `additionalProperties: false`.
- **R3.** Cada petición crea su instancia de tools **cerrada** sobre su `TenantContext`: no hay estado compartido entre peticiones ni entre tenants.
- **R4.** La capa de datos recibe el `tenantId` **solo** desde el código del servidor, y toda consulta filtra por él. Un tenant desconocido es un error, jamás un «respaldo» a otro tenant.
- **R5.** Supabase con RLS activo y sin políticas públicas; solo el backend accede, con rol de servicio.
- **R6.** El rol `carriersfy_ops` usa credenciales y emisión separadas; ningún token de cliente puede portarlo.
- **R7.** Toda llamada queda auditada con tenant, identidad, rol, tool y resultado.
- **R8.** Para roles de cliente no existen tools de agregación entre tenants: ni siquiera «totales de la plataforma».

### 5.2 Plan de pruebas de aislamiento
| # | Prueba | Estado |
|---|---|---|
| T1 | Sin token → 401 | ✅ Superada en local (evidencia §8) |
| T2 | Token inválido → 401 | ✅ Superada en local |
| T3 | Token del tenant A + parámetro `locationId` del tenant B → devuelve datos de A, el parámetro se ignora | ✅ Superada en local (146 min de cfsif, no los 812 del demo) |
| T4 | Dos tenants, misma tool → cada uno recibe solo sus datos | ✅ Superada en local |
| T5 | Barrido automático: con el token de A se llaman **todas** las tools y se busca cualquier cadena de datos de B en las respuestas (y viceversa) | ⏳ Al conectar el proveedor de datos real (Fase 1 completa) |
| T6 | Token expirado / audiencia incorrecta / firma inválida → 401 | ⏳ Con el servidor de autorización real |
| T7 | Rol `team` (solo lectura) intenta una tool de acción → rechazado por scope | ⏳ Fase 2, con las tools de acción |
| T8 | Cada llamada deja su fila en `mcp_audit_log` con el tenant correcto | 🟡 Hoy: línea de log por llamada (verificado); la fila en Supabase llega con el proveedor real |

**Compuerta:** sin T5–T8 superadas no hay piloto con cliente real, aunque el resto esté listo. Es la mitigación del riesgo n.º 1 del boceto.

---

## 6. Relación con el conector de GHL y con BYOK — las tres puertas

**Declaración (nota de Juan, 2026-12-01):** el MCP de Carriersfy **cumple la intención de la arquitectura BYOK de la casa** (documento **EO-030**, vigente desde el **2026-07-30**: el cliente conecta sus propias cuentas y paga su consumo de AI directamente a su proveedor; Carriersfy cobra la plataforma/servicio, no el consumo).

El MCP lo logra **desde el lado del cliente**:

- El cliente usa **su propio plan de Claude/ChatGPT** para llamar a nuestro servidor: la inferencia —el consumo de tokens— ocurre en **su** cuenta, la paga **él** a su proveedor de IA, y Carriersfy no la intermedia ni la revende. Lo que Carriersfy cobra es lo de siempre: la plataforma y el servicio (su Empleado Digital operando 24/7).
- Y resuelve la **objeción histórica que frenó el BYOK en staging**: para usar el MCP **no se instala nada en la web ni en los módulos del cliente**, y no se le piden sus credenciales dentro de nuestra plataforma. La conexión vive en la IA del cliente, apuntando hacia nosotros.

Las tres puertas de la casa, distinguidas:

| Puerta | Dónde vive | Dirección | Estado |
|---|---|---|---|
| **Connector Platform** (app del Marketplace de HighLevel) | **Dentro del CRM**: en la ubicación del cliente en HighLevel | Nosotros dentro de su CRM: portal del cliente, botón de reactivación, base del auto-onboarding | ✅ Aprobada y en operación |
| **BYOK (EO-030)** | **Las credenciales del cliente dentro de nuestra plataforma**: el cliente conecta sus cuentas/claves en nuestros sistemas y paga su consumo directo | Su consumo dentro de nuestra casa | 🟡 Construido en **staging**; no pasó a producción por la objeción de conectar plataformas en la web y los módulos del cliente |
| **MCP de Carriersfy** (este diseño) | **Nuestra Fábrica dentro de la IA del cliente**: su Claude/ChatGPT, con su plan, llama a nuestro servidor | La Fábrica entra en la herramienta que el cliente ya usa | 🔨 En construcción (Fase 1) |

Las tres puertas comparten **el mismo motor** — el backend de la Connector Platform —: si una puerta cambia (reglas de un marketplace, de un cliente de IA), el motor queda. El MCP es, de las tres, la que cumple la intención BYOK con menos fricción: ni instalación, ni credenciales del cliente en nuestra plataforma, y su consumo pagado por él en su propia cuenta de IA.

---

## 7. Qué queda FUERA del MVP

- **Tools del boceto no-MVP:** `get_business_summary`, `cancel_appointment`, `reschedule_appointment`, `send_follow_up`, `list_factory_alerts`, `update_employee_setting`. Entran, si entran, en fases posteriores y con su propio diseño (la de envío saliente, `send_follow_up`, es la de mayor superficie de abuso y exige límites y registro reforzados).
- **Dinero:** ninguna tool toca pagos, reembolsos ni facturación — en ninguna fase de este diseño.
- **Borrado:** no existe ni existirá tool de borrado en el MCP.
- **Configuración profunda del empleado:** prompts, entrenamiento y ajustes fuera de lista blanca quedan en la Fábrica, no en el MCP.
- **Publicación:** nada de registro en directorios (oficial, Claude, ChatGPT, comunitarios) en esta fase — la Fase 4 del boceto llega después del piloto.
- **Despliegue:** el servidor no está desplegado en internet; corre solo en local.
- **Datos reales de clientes:** el andamiaje usa datos de ejemplo. El primer tenant real será el de la propia casa (tenant cero: CFSIF); un cliente externo entra solo tras la compuerta de aislamiento de §5.2.

---

## 8. Prueba local del andamiaje (arranque de Fase 1)

Construido en `server/` (guía en `server/README.md`): servidor Streamable HTTP con el SDK oficial, las **7 tools de solo lectura** implementadas contra `SampleDataProvider` con dos tenants de ejemplo (tenant cero `cfsif` y `cliente-demo`), autenticación por token con el contrato de §3.3, auditoría por llamada y esquema de Supabase en `server/db/schema.sql`.

**Resultado: 8/8 verificaciones superadas** (evidencia cruda completa en `server/PRUEBA-LOCAL.md`):

| # | Verificación | Resultado |
|---|---|---|
| 1 | `initialize` | ✅ `protocolVersion 2025-03-26`, `serverInfo: carriersfy-mcp 0.1.0` |
| 2 | `tools/list` | ✅ Exactamente las 7 tools de solo lectura; esquemas con `additionalProperties: false` |
| 3 | `tools/call get_employee_status` (cfsif) | ✅ «Sofify», activa, 5 canales conectados |
| 4 | `tools/call get_minutes_usage` (cfsif) | ✅ 146 / 1.000 min |
| 5 | `tools/call get_minutes_usage` (cliente-demo) | ✅ 812 / 1.000 min — datos distintos por tenant |
| 6 | Aislamiento: token cfsif + `locationId: "cliente-demo"` | ✅ Devolvió cfsif (146 min): el parámetro no se lee en ninguna ruta de código |
| 7 | Sin token | ✅ HTTP 401 |
| 8 | Token inválido | ✅ HTTP 401 |

Las 5 tools restantes también se llamaron con éxito, y cada llamada dejó su línea de auditoría en el log. Compilación TypeScript sin errores (`tsc --noEmit`).

---

## 9. Bloqueos y decisiones pendientes para la Fase 1 completa

| # | Punto | Tipo | Qué se necesita |
|---|---|---|---|
| B1 | **Servidor de autorización OAuth 2.1** | Decisión + construcción | Elegir implementación: (a) Cloudflare Workers con su librería OAuth, (b) emitir desde el backend de la Connector Platform, o (c) IdP hospedado. El andamiaje ya aísla este punto tras `resolveTenant()`; es el primer bloque de la Fase 1 completa. |
| B2 | **Hospedaje y dominio** `mcp.carriersfy.ai` | Decisión | Workers vs hosting del backend del conector (criterio D5). Requiere tocar DNS de carriersfy.ai cuando se decida desplegar — fuera del alcance de esta fase por la regla de no desplegar. |
| B3 | **Proveedor de datos real** | Credenciales (no pedidas ni registradas) | (a) Acceso del backend de la Connector Platform a la API de HighLevel por ubicación (tokens que custodia la app aprobada); (b) proyecto Supabase de la casa donde aplicar `db/schema.sql` y poblar `mcp_tenants`/`mcp_identities`. Todo por variables de entorno del servidor, jamás en archivos del repo. |
| B4 | **Piloto externo** | Permiso del cliente | El tenant cero (CFSIF) no necesita permiso. Brazil Signs como primer cliente real solo con su sí expreso — coherente con su objeción histórica a conectar plataformas (la misma que frenó el BYOK en staging); el MCP precisamente no instala nada en su web, y ese es el argumento para pedírselo cuando T5–T8 estén superadas. |
| B5 | **Medidor de minutos** | Dependencia de Fábrica | `get_minutes_usage` en vivo depende del medidor de minutos del paso 12 de la Fábrica; mientras tanto, la tabla `mcp_minutes_usage` se puede alimentar del registro de uso disponible. No bloquea las demás tools. |

**Siguiente paso propuesto:** construir B1 (servidor de autorización) + B3 (proveedor real contra tenant cero) y correr T5–T8. Con eso la Fase 1 queda completa y probada desde Claude/ChatGPT contra la ubicación de la propia casa.

---

## 10. Fase 1.1 — Mejora señalada por la tesis de dashboards (2026-12-02)

Referencia: video de @berninimosaas «Los dashboards están en vía de extinción» (compartido por Juan el 2026-12-02): el dashboard embebido muere; cada cliente construirá sus vistas sobre el MCP del proveedor. Criterios que pide a un MCP: disponibilidad de información, paginación y acceso.

Auditoría del código en producción contra esos criterios (2026-12-02):
- **Acceso ✅** — OAuth 2.1 propio, aislamiento por tenant verificado (24/24).
- **Disponibilidad de información — parcial** — 7 tools de lectura; faltan superficies: facturación/pagos, reseñas, campañas y agregados/resúmenes.
- **Paginación ❌** — las tools de lista solo aceptan `limit` (1–50, default 10) y cortan con slice; no hay cursor ni total. Un cliente con cientos de registros (Brazil Signs: 184 oportunidades abiertas) no puede recorrer su historial completo desde su IA.

**Trabajo de la Fase 1.1:** paginación por cursor + campo `total` en `list_recent_leads`, `list_recent_conversations` y `list_appointments`; después, nuevas superficies de información según lo pida el piloto.
