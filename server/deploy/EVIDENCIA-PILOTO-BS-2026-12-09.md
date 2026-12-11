# Evidencia — Piloto MCP Brazil Signs (primer cliente conectado)

**Orden de Juan (2026-12-09 16:11 EST):** el piloto debe quedar documentado
para promoción y como evidencia en GitHub.
**Cliente piloto:** Brazil Signs (Marice) — primer cliente externo que conecta
la operación de su negocio a su propio Claude mediante el conector de
Carriersfy SI Factory, en modo **solo lectura**.
**Documento técnico completo del día:** `NOTA-CLIENTE-PILOTO-BS-2026-12-09.md`
(mismo directorio). Este archivo es la línea de tiempo de evidencia; la nota
es el detalle técnico.

---

## Línea de tiempo verificada

### 2026-12-03 — Entrega de la cuenta piloto
- Se entregó a Marice la cuenta del piloto (`carlos-brazil-signs`).
- **Hecho registrado:** esa cuenta era la credencial de login del
  consentimiento, **no** un cliente OAuth registrado. Ese desajuste es la
  causa del primer error de conexión del 2026-12-09 (ver 13:29).

### 2026-12-09 13:29–13:47 EST — Registro del cliente OAuth y verificación
- **Síntoma (≈13:29):** al pulsar «Conectar», Marice recibió de nuestro
  servidor «Solicitud no válida — el cliente o la dirección de retorno no
  están registrados».
- **Causa exacta:** su Claude presentaba como `client_id` el usuario del
  piloto, que nunca existió como cliente OAuth; el alta administrativa solo
  generaba IDs aleatorios `cfsif_<uuid>`.
- **Arreglo:** el alta administrativa (`POST /oauth/register`, con el token
  de administración; el registro público sigue cerrado) acepta ahora un
  `client_id` explícito opcional, validado y con rechazo de duplicados.
  Cambios en `src/oauth/server.ts`, `src/oauth/store.ts`,
  `src/oauth/kv-store.ts`, `src/oauth/do-store.ts`.
- **Despliegue:** Worker `carriersfy-mcp`, versión
  `a35143b9-28dd-4818-930d-8afd9fa47b0e`.
- **Alta en producción:** cliente `carlos-brazil-signs` («Claude — Brazil
  Signs (piloto)»), público con PKCE, **solo lectura**
  (`operation:read factory:read`), redirect registrado:
  `https://claude.ai/api/mcp/auth_callback`.
- **Verificación (13:47, flujo simulado completo contra producción, 2
  corridas):** authorize → 200 login → consentimiento (ubicación de Brazil
  Signs) → 302 con código al callback de Claude → canje PKCE → token con
  tenant `brazil-signs` → `tools/list` 7/7 → llamada real
  `list_recent_conversations` con datos **en vivo** del cliente
  (`dataSource: "live"`). `/health`: `brazil-signs: "live"`.

### 2026-12-09 ~15:13–15:30 EST — Rotación de la clave del piloto
- **Motivo:** Marice reintentó y el login rechazó la clave que tecleaba,
  aunque la credencial almacenada pasaba nuestras simulaciones (13:47 y
  15:13). Por orden de Juan se cerró el ciclo de prueba-y-error de su lado.
- **Cambio:** clave nueva generada (16 caracteres, sin caracteres ambiguos
  ni símbolos), instalada como secreto del Worker (`OAUTH_DEV_USERS`) y
  sincronizada en el almacén local de la casa (permisos 600). La clave
  anterior quedó invalidada. La clave en sí **no** consta en ningún
  documento de este repo.
- **Verificación completa contra producción tras la rotación:** control
  negativo (una clave incorrecta es rechazada con 401) → login con la clave
  nueva aceptado → consentimiento → canje PKCE → token con claims del
  tenant `brazil-signs` y scopes de solo lectura → `tools/list` 7/7 →
  lectura real con datos en vivo → sesión de prueba revocada.

### 2026-12-09 ~15:48 EST — Flujo en vivo de Marice: «Server not responding»
- Marice completó **todo** el flujo en vivo con la clave nueva: login ✓ →
  consentimiento «Elige tu negocio — Brazil Signs» → «Autorizar acceso de
  solo lectura» ✓. Al volver a su Claude, el conector quedó en
  **«Server not responding»**.
- **Causa raíz (probada contra producción el mismo día): la URL del
  conector.** Las instrucciones decían añadir el conector con
  `https://mcp.carriersfy.ai` (la raíz), pero el Worker solo servía el
  transporte en `/mcp`; la raíz respondía 404. El descubrimiento OAuth va
  por las rutas de metadatos del host (que sí responden), por eso login y
  consentimiento funcionaron; tras autorizar, Claude hace `POST /` con
  `initialize`, recibe el 404 y declara «Server not responding». Nuestras
  simulaciones siempre usaron `/mcp`: por eso nunca vieron el fallo.
- **Evidencia clave:** `POST https://mcp.carriersfy.ai/` con `initialize`
  y un token válido del piloto recién emitido → **404**
  `{"error":"not_found"}` (exactamente la respuesta que recibió su
  Claude). El mismo patrón contra `/mcp` → 200 en las tres versiones de
  protocolo probadas (2025-03-26, 2025-06-18, 2024-11-05),
  `notifications/initialized` → 202, `tools/list` → 200 con las 7
  herramientas.

### 2026-12-09 ~15:55 EST — Arreglo desplegado y verificado
- **Autorización:** Juan, 2026-12-09 15:53 EST («Sí, despliega el arreglo
  ahora»).
- **Cambio:** en `src/worker.ts`, el transporte atiende ahora en
  `path === "/mcp" || path === "/"`; GET/DELETE en `/` → 405, igual que en
  `/mcp`. Sin tocar el OAuth ni la validación del token (el JWT no depende
  del path). `tsc --noEmit` limpio.
- **Despliegue:** Worker `carriersfy-mcp`, versión
  **`fb23907a-a656-4c64-bf08-25e25365a722`**.
- **Verificación completa contra producción (16/16 pasos)** con el patrón
  real de Claude contra la **raíz** y un flujo OAuth fresco del piloto:
  authorize → login → consentimiento → canje PKCE → token del tenant →
  `POST /` initialize → 200 `text/event-stream` →
  `POST /` notifications/initialized → 202 → `POST /` tools/list → 200,
  7 herramientas → `POST /` tools/call `list_recent_conversations` →
  datos **en vivo** de Brazil Signs. Regresión: `/mcp` igual que antes;
  `/health` con `brazil-signs: "live"`. Sesión de prueba revocada.

### 2026-12-09 16:29 EST — ✅ Primera consulta de la cliente, con datos en vivo
- Marice hizo en su Claude la pregunta de prueba («¿Qué conversaciones de
  Brazil Signs están esperando respuesta y desde cuándo?») y su Claude
  respondió usando el conector («Loaded tools, used Carriersfy
  integration» visible en su pantalla): **«Hay 20 conversaciones de
  WhatsApp esperando respuesta en Brazil Signs»**, con tabla de contacto,
  último mensaje, espera y tema (Rocendo Mayorquin hoy 2:16 PM «Me puede
  llamar» a la cabeza).
- **Evidencia:** `evidencia/primera-consulta-marice-2026-12-09.jpg`
  (fotografía de su pantalla, reenviada por Marice a Juan el 2026-12-09 a
  las 16:29 EST; sha256
  `dd9793d1e7a0c0b807560a539c23a82e3371364fe01bb95695b193ee4d87e967`).
- **Contraste contra el CRM y cierre del piloto:** ver la sección
  «Cierre del piloto» al final de este documento.

### 2026-12-09 16:03 EST — ✅ Conector CONECTADO en el Claude de la cliente
- Marice pulsó «Reconnect» y envió la captura: la página del conector
  **Carriersfy** en su Claude muestra **«✓ Connected»**, con la URL
  `https://mcp.carriersfy.ai` y las **7 herramientas de solo lectura**
  listadas:
  `get_activation_checklist` · `get_deployment_status` ·
  `get_employee_status` · `get_minutes_usage` · `list_appointments` ·
  `list_recent_conversations` · `list_recent_leads`.
- **Evidencia:** `evidencia/conector-conectado-2026-12-09.jpg`
  (fotografía de su pantalla, reenviada por Marice a Juan el 2026-12-09 a
  las 16:03–16:07 EST; sha256
  `20d439b183ed9c7bb3e02fb551b57d61e42cb4f9db166fd68046f7dadb3e10a3`).

---

## Contexto — Carriersfy llegó antes (fechas de la casa, verificables)

Este piloto no nace hoy: es el paso final de una línea que la casa ya
traía en producción. Fechas propias, todas con respaldo en el proyecto:

- **2026-12-01 (noche):** Fase 1 del conector construida (ruta aprobada
  por Juan ese día, 18:17 EST). Fuente: `FASE-1.md`.
- **2026-12-02:** el conector queda **en producción**
  (`mcp.carriersfy.ai`), **publicado en el Official MCP Registry** y
  **en vivo en el directorio de conectores de Claude**
  (`claude.ai/directory/carriersfy-si-factory-mcp`), con operación
  multi-cliente y el piloto de Brazil Signs registrado el mismo día.
  Fuentes: artículo de la casa `documentacion/articulo-web-mcp.md`
  («en vivo desde el 2026-12-02») y el historial del repo (commits
  `c6041e4` producción, `c1efd2a` Registry, `270410a` listing del
  Directory, `b6b538b` multi-tenant + piloto registrado).
- **2026-12-03:** cuenta del piloto entregada a la cliente.
- **2026-12-09:** la cliente se conecta en vivo y su conector queda
  «✓ Connected» (esta evidencia). Su propia captura muestra el conector
  viviendo dentro de la sección actual de **Plugins** de su Claude.

**Formulación defendible de la comparación:** cuando las plataformas
apenas empezaban a abrir sus conectores, Carriersfy ya tenía el suyo en
producción, publicado y con un cliente real en piloto. La comparación se
apoya **solo** en las fechas propias de arriba: en el proyecto no consta
ninguna fecha de lanzamiento de Anthropic verificada con fuente, y este
documento no afirma ninguna.

---

## Cierre del piloto — ✅ COMPLETADO (2026-12-09 16:29 EST)

- [x] Captura de la **pregunta de prueba** en el Claude de Marice
      («¿Qué conversaciones de Brazil Signs están esperando respuesta y
      desde cuándo?») con la respuesta generada desde los datos del
      conector: `evidencia/primera-consulta-marice-2026-12-09.jpg`
      (sha256
      `dd9793d1e7a0c0b807560a539c23a82e3371364fe01bb95695b193ee4d87e967`,
      idéntico al original reenviado por la cliente).
- [x] **Contraste contra el CRM (2026-12-09 ~16:31 EST, solo lectura,**
      ubicación `AKvq7W5VLWwZ6AKIcQcM`): la búsqueda de conversaciones
      del CRM se replicó de forma independiente sobre la misma ventana
      que lee la herramienta (las 100 conversaciones más recientes,
      18 nov – 9 dic). Resultado:
      - **Conteo exacto:** 20 conversaciones con el último mensaje
        entrante y sin respuesta posterior; **las 20 son WhatsApp** —
        el «20» de su Claude coincide.
      - **Las 12 filas visibles en la captura coinciden una a una** con
        el CRM (contacto, hora del último mensaje, espera y tema):
        Rocendo Mayorquin (hoy 2:16 PM, «Me puede llamar») · Manny
        (ayer 12:47 PM, construcción de piscina) · Suyin Sign Zhao
        (7 dic 9:26 PM, «OK») · Ricardo (7 dic 1:29 PM, cuenta GAF
        Equipment) · Sergio Rodriguez / PR Towing (7 dic 1:08 PM) ·
        contacto «,🤫» (7 dic 12:53 PM, sin texto) · Jessi (6 dic
        9:01 PM, «Buenas noches») · Ariel (4 dic 1:58 PM) · Leo
        (4 dic 11:41 AM, link de Google) · Cali (3 dic 3:14 PM) ·
        Delvis (3 dic 12:26 PM) · JLG (3 dic 11:36 AM).
      - **Las 8 restantes** (fuera del encuadre de la foto) están en el
        CRM y completan las 20: Ana Chacon (3 dic), Fern (2 dic),
        AM Miles (2 dic), JRG (1 dic), Jess (1 dic), W (30 nov),
        JLB Sign (30 nov) e Ismel Gonzalez Corzo (27 nov).
- [x] **Veredicto: piloto verificado de punta a punta** — la cliente se
      conectó desde su propio Claude, hizo su primera consulta real y la
      respuesta coincide con el estado en vivo de su CRM.

### Diferencia documentada — el caso Jose Fundora (sin maquillar)

Jose Fundora **no aparece** en la lista de las 20, y nuestro panel del
día lo contaba como «esperando respuesta». Las dos cifras son correctas
bajo criterios distintos, y la diferencia queda registrada:

- **El hilo real (CRM, mensajes):** el 9 dic a las 8:50 AM Jose escribió
  («El numero correcto es 305-688-2235… déjenos saber, y manden una
  foto…») y **en el mismo minuto** salió un mensaje automático de
  ausencia («Gracias por comunicarse con Brazil Signs. Nuestras oficinas
  se encuentran actualmente cerradas…»), sin usuario humano detrás.
  Ninguna persona ni Sofía le ha respondido de fondo.
- **El criterio de la herramienta** decide «esperando» solo por la
  dirección del último mensaje del resumen de la conversación
  (`lastMessageDirection`): como el último mensaje es ese saliente
  automático, la dirección queda «outbound» y Jose no entra en la lista.
- **El criterio de nuestro panel** era de fondo (¿alguien respondió de
  verdad?), por eso sí lo contaba.
- **Consecuencia práctica:** quien consulte por el conector no verá a
  Jose Fundora entre los que esperan, aunque en la práctica sigue sin
  respuesta humana. Es una limitación conocida del criterio (dirección
  del último mensaje), no un error en los datos devueltos: todo lo que
  la herramienta sí listó es exacto.

## Alcance exacto de lo verificado (sin inflar)

- La conexión del cliente es **solo lectura**: el conector no escribe, no
  modifica ni opera nada en el negocio; consulta información.
- La primera consulta hecha **por la cliente misma** (2026-12-09
  16:29 EST) quedó contrastada contra su CRM con coincidencia exacta en
  el conteo (20) y en las 12 filas visibles de su captura; la única
  diferencia detectada es de criterio, no de datos, y está documentada
  arriba (caso Jose Fundora).
- Ninguna credencial consta en este documento ni en las capturas
  versionadas.
