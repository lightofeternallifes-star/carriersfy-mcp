# MCP de Carriersfy SI Factory

> **In English:** This repository documents and contains the production code of the
> **Carriersfy SI Factory MCP server** — a multi-tenant Model Context Protocol server
> that lets a client's own AI assistant query the operation of their Digital Employee
> (status, minutes, leads, conversations, appointments, factory stage) under their own
> consent. It runs its **own OAuth 2.1 authorization server** (Dynamic Client
> Registration RFC 7591, mandatory PKCE S256, rotating refresh tokens with family
> revocation), and the tenant is **always** derived from signed token claims — never
> from request parameters. Live endpoint: **https://mcp.carriersfy.ai**

**La Fábrica de Empleados Digitales, dentro de la IA del cliente.**

Carriersfy SI Factory construye Empleados Digitales que atienden negocios
24/7 (voz, WhatsApp, SMS, email y chat web, con su CRM). Este servidor MCP
es la puerta estándar para que **la IA que el cliente ya usa** — su
asistente con soporte MCP — consulte la operación de **su** Empleado
Digital sin entrar a ningún panel: estado del empleado, minutos del plan,
leads recientes, conversaciones, citas y la etapa de la fábrica en la que
va su despliegue.

Un solo servidor para todos los clientes (**multi-tenant**): cada cliente
se conecta con su propio consentimiento OAuth y el servidor deriva su
tenant (su ubicación) del **claim firmado `cfsif:tenant`** del access
token. La ubicación **nunca** llega como parámetro: ninguna petición puede
pedir los datos de otro negocio.

**Endpoint en producción:** https://mcp.carriersfy.ai
**Estado:** Fase 1 en producción (1 de diciembre de 2026) — solo lectura.

## Arquitectura

- **Servidor MCP remoto** (Streamable HTTP) **+ servidor de autorización
  OAuth 2.1 en el mismo motor** — el mismo backend que la Carriersfy
  Connector Platform; sin infraestructura paralela.
- **OAuth 2.1 propio:**
  - Descubrimiento: metadata RFC 8414 y Protected Resource Metadata RFC 9728.
  - **Registro dinámico de clientes (DCR, RFC 7591).**
  - Autorización con **PKCE S256 obligatorio**.
  - Access tokens **RS256** (JWKS propio) con claims `cfsif:tenant`,
    `cfsif:location` y `cfsif:role`: el tenant se fija en el
    **consentimiento**, donde el usuario elige SU ubicación entre las
    ligadas a su identidad, y queda firmado en el token.
  - **Refresh tokens rotativos** con detección de reutilización y
    **revocación de la familia completa**; revocación RFC 7009.
- **Enforcement de scopes por herramienta:** sin el scope, la herramienta
  ni siquiera existe para ese token.
- **7 herramientas de solo lectura:**

  | Tool | Qué devuelve |
  |---|---|
  | `get_employee_status` | Estado del Empleado Digital: activo/pausado, canales, última actividad, alertas |
  | `get_minutes_usage` | Minutos del ciclo: usados, límite del plan, % y proyección |
  | `list_recent_leads` | Leads recientes (nombre, fecha, canal, estado) |
  | `list_recent_conversations` | Conversaciones recientes y quién respondió |
  | `list_appointments` | Citas de hoy / próximos 7 / próximos 30 días |
  | `get_deployment_status` | Etapa de la fábrica (de 8) y qué falta para avanzar |
  | `get_activation_checklist` | Checklist de activación y dueño de cada pendiente |

  Cada respuesta **declara su fuente**: `live` (API de HighLevel),
  `house-store` (almacén de la casa) o `sample` (ejemplo). El token de
  HighLevel de cada ubicación lo custodia el backend de la casa y **nunca**
  sale hacia el cliente de IA.
- **Runtime:** Cloudflare Workers (Worker `carriersfy-mcp`), con el mismo
  código de negocio que el servidor Node/Express de desarrollo — los
  handlers OAuth son neutros de plataforma.
- **Almacén OAuth compartido:** un **Durable Object global** con
  consistencia fuerte (clientes DCR, códigos, refresh tokens y
  revocaciones compartidos entre isolates; las lecturas destructivas
  `take*` son atómicas). La implementación equivalente sobre KV
  (`KvOAuthStore`) queda en el código y se activa añadiendo el binding.
- **Auditoría:** cada llamada deja su fila con identidad, tenant y fuente
  declarada.

Las herramientas de acción (`book_appointment`, `request_reactivation`,
`generate_report`) son de la **Fase 2** y aún no están implementadas.

## Evidencia

- **Suite de aislamiento T5–T8: 18/18** — en Node **y** sobre el runtime de
  Workers (workerd): barrido cruzado entre tenants sin una sola fuga,
  suplantación (firma alterada, clave ajena, expirado, ausente) → 401,
  reutilización de refresh token → familia revocada.
- Verificador JWT **6/6** · adaptador de HighLevel contra stub con formas
  reales de la API **9/9** · prueba de humo **8/8**.
- **Flujo OAuth completo verificado contra la URL pública**
  (DCR → authorize → login → consentimiento → token PKCE → tools/list →
  tools/call → revoke), en corridas repetidas.
- Detalle completo en [`server/PRUEBA-LOCAL.md`](server/PRUEBA-LOCAL.md) y
  estado del despliegue en [`server/deploy/RUNBOOK.md`](server/deploy/RUNBOOK.md).

## Diseño

El diseño cerrado — decisiones, modelo de tenant, compuertas de seguridad
y plan de pruebas — está en [`DISENO.md`](DISENO.md); el registro de
cierre de la Fase 1, en [`FASE-1.md`](FASE-1.md). El detalle técnico del
servidor (arranque local, estructura, cómo funciona el tenant) está en
[`server/README.md`](server/README.md).

## Precedencia BYOK (nota de exactitud)

En **julio de 2026** Carriersfy documentó (decisión EO-030, con migración
EO-043) la **arquitectura de cuentas propias del cliente**: el cliente
conecta SUS credenciales de IA dentro de la plataforma y paga su consumo
directamente. **Anthropic lanzó esa misma arquitectura como Linked Billing
el 17 de noviembre de 2026.** Este servidor MCP es el vehículo comercial
de esa arquitectura por la vía estándar: el cliente conecta su IA con sus
propias cuentas, y la Fábrica responde solo por su negocio.

## Licencia

Copyright © 2026 Carriersfy LLC. All rights reserved. Este repositorio se
publica como evidencia y portafolio; no se concede licencia de uso del
código. Ver [`LICENSE`](LICENSE).
