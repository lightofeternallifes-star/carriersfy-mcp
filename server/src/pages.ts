/**
 * Páginas públicas del servidor MCP: /privacy y /support.
 *
 * Los textos son los borradores aprobados del paquete de envío al Claude
 * Connectors Directory (documentacion/directory-submission-checklist.md,
 * Apéndices A y B): español completo + resumen en inglés. Complementan —
 * no sustituyen — la política general de Carriersfy SI Factory
 * (https://carriersfy.ai/privacy). Sin promesas que el servidor no cumpla:
 * solo lectura, ubicación fijada en el token, sin credenciales de clientes.
 */

function shell(title: string, body: string): string {
  return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} — Carriersfy SI Factory</title>
<style>
  body { font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
         margin: 0; color: #1a1a1a; background: #ffffff; line-height: 1.6; }
  main { max-width: 760px; margin: 0 auto; padding: 2.5rem 1.25rem 3rem; }
  header p.brand { font-weight: 700; letter-spacing: .02em; margin: 0 0 .25rem; }
  h1 { font-size: 1.7rem; line-height: 1.25; margin: .25rem 0 1rem; }
  h2 { font-size: 1.15rem; margin: 1.8rem 0 .5rem; }
  p, li { font-size: 1rem; }
  .updated { color: #555; }
  hr { border: none; border-top: 1px solid #ddd; margin: 2.5rem 0; }
  footer { color: #555; font-size: .9rem; margin-top: 2.5rem; }
  a { color: #0b5cad; }
</style>
</head>
<body>
<main>
<header><p class="brand">Carriersfy SI Factory</p></header>
${body}
<footer>Carriersfy SI Factory (Carriersfy LLC) · Miami, EE. UU. · <a href="mailto:hello@carriersfy.ai">hello@carriersfy.ai</a></footer>
</main>
</body>
</html>`;
}

export const PRIVACY_HTML = shell(
  "Política de privacidad — Servidor MCP",
  `<h1>Política de privacidad — Servidor MCP de Carriersfy SI Factory</h1>
<p class="updated">Última actualización: 1 de diciembre de 2026</p>

<h2>Qué es este servicio</h2>
<p>El servidor MCP de Carriersfy SI Factory (<code>mcp.carriersfy.ai</code>) permite que el asistente de IA que un negocio ya usa consulte, <strong>solo en modo de lectura</strong>, la operación de su propio Empleado Digital: su estado, los minutos de voz de su plan, sus leads recientes, sus conversaciones, sus citas y el avance de su despliegue y activación. El servidor no escribe, no modifica, no cobra ni borra datos.</p>

<h2>Qué datos se consultan</h2>
<p>Únicamente los datos de operación del negocio autenticado, procedentes de su propio CRM conectado con Carriersfy. Cada consulta devuelve datos de <strong>un solo negocio: el del token con el que se autorizó la sesión</strong>.</p>

<h2>Cómo sabemos qué negocio es</h2>
<p>La ubicación (location) del negocio viaja fijada en los claims del token de acceso firmado que emite nuestro propio servidor de autorización OAuth 2.1. Ninguna herramienta acepta un identificador de negocio como parámetro: es técnicamente imposible pedir los datos de otro negocio cambiando un valor en la petición.</p>

<h2>Qué guardamos</h2>
<ul>
<li>Los registros del protocolo OAuth: clientes registrados dinámicamente (nombre del cliente y URIs de redirección), códigos de autorización de vida corta, y los tokens de acceso y de refresco emitidos, que son <strong>revocables</strong> en cualquier momento (endpoint de revocación RFC 7009 y rotación de tokens de refresco con revocación de familia ante reutilización).</li>
<li>Un registro de auditoría de cada llamada: negocio, identidad, herramienta, resultado y hora. No guardamos el contenido devuelto por las herramientas.</li>
<li><strong>No almacenamos contraseñas ni credenciales de los sistemas del cliente.</strong> El acceso a los datos se hace con las integraciones autorizadas por el propio negocio; la única credencial en juego es el token OAuth revocable descrito arriba.</li>
</ul>

<h2>Qué no hacemos</h2>
<p>No vendemos datos. No usamos los datos de un negocio para servir a otro. No usamos los datos consultados para entrenar modelos. No mostramos publicidad.</p>

<h2>Conservación y borrado</h2>
<p>Los tokens revocados o caducados dejan de dar acceso de inmediato. Los registros de auditoría se conservan el tiempo necesario para seguridad y soporte. Para solicitar la eliminación de los datos de registro de su negocio, escriba a <strong>hello@carriersfy.ai</strong>.</p>

<h2>Contacto</h2>
<p>Carriersfy SI Factory (Carriersfy LLC), Miami, EE. UU. — hello@carriersfy.ai. Política general: <a href="https://carriersfy.ai/privacy">https://carriersfy.ai/privacy</a></p>

<hr>

<h2>Privacy Policy — Carriersfy SI Factory MCP Server (English summary)</h2>
<p>This server lets a business's own AI assistant query, <strong>in read-only mode</strong>, the operation of its own Digital Employee (status, voice minutes, recent leads, conversations, appointments, deployment and activation progress). It never writes, charges, or deletes data. The business's location is bound into the signed OAuth 2.1 access-token claims; no tool accepts a business identifier as a parameter, so one business can never query another's data. We store only OAuth protocol records (dynamically registered clients, short-lived authorization codes, and <strong>revocable</strong> access/refresh tokens with rotation and family revocation) and a per-call audit log (business, identity, tool, result, timestamp) — never the returned content, and <strong>never client-system passwords or credentials</strong>. We do not sell data, do not use one business's data to serve another, and do not train models on it. Contact: hello@carriersfy.ai. Full policy: <a href="https://carriersfy.ai/privacy">https://carriersfy.ai/privacy</a></p>`,
);

export const SUPPORT_HTML = shell(
  "Soporte — Servidor MCP",
  `<h1>Soporte — Servidor MCP de Carriersfy SI Factory</h1>

<h2>Contacto</h2>
<p><strong>hello@carriersfy.ai</strong> — atendemos en español e inglés. Para problemas de seguridad, escriba al mismo correo con el asunto «Seguridad MCP».</p>

<h2>Qué es este conector</h2>
<p>Servidor MCP remoto (<code>https://mcp.carriersfy.ai</code>) que expone 7 herramientas de <strong>solo lectura</strong> sobre la operación del Empleado Digital del negocio autenticado: estado del empleado, uso de minutos, leads recientes, conversaciones recientes, citas, estado de despliegue y lista de activación.</p>

<h2>Cómo se conecta</h2>
<p>Desde su asistente de IA compatible con MCP, añada el servidor <code>https://mcp.carriersfy.ai/mcp</code>. El asistente le pedirá autorizar el acceso con OAuth 2.1 (registro dinámico + PKCE): usted inicia sesión, elige su ubicación y aprueba los permisos de lectura. La ubicación queda fijada en el token; ninguna herramienta puede consultar otro negocio.</p>

<h2>Problemas frecuentes</h2>
<ul>
<li><em>«Unauthorized» / error 401:</em> el token caducó o fue revocado; vuelva a autorizar el conector desde su asistente.</li>
<li><em>No aparece alguna herramienta:</em> las herramientas visibles dependen de los permisos (scopes) aprobados al autorizar; revoque y vuelva a autorizar para aprobar el conjunto completo.</li>
<li><em>Los datos parecen de ejemplo:</em> si su ubicación aún no está conectada en vivo, el servidor lo declara en cada respuesta (campo <code>dataSource</code>).</li>
</ul>

<h2>Revocar el acceso</h2>
<p>Puede revocar el token en cualquier momento desde su asistente o escribiéndonos a hello@carriersfy.ai; la revocación es inmediata.</p>

<h2>Estado del servicio</h2>
<p><a href="https://mcp.carriersfy.ai/health">https://mcp.carriersfy.ai/health</a></p>

<hr>

<h2>Support — Carriersfy SI Factory MCP Server (English summary)</h2>
<p>Contact: <strong>hello@carriersfy.ai</strong> (Spanish and English; security issues: same address, subject "MCP Security"). Remote MCP server at <code>https://mcp.carriersfy.ai/mcp</code> exposing 7 <strong>read-only</strong> tools about the authenticated business's Digital Employee. Connect by adding the server to any MCP-compatible AI assistant and approving the OAuth 2.1 flow (dynamic registration + PKCE); your location is bound into the token. 401 errors mean the token expired or was revoked — re-authorize. Visible tools depend on the scopes you approved. Access can be revoked at any time, effective immediately. Service status: <a href="https://mcp.carriersfy.ai/health">https://mcp.carriersfy.ai/health</a></p>`,
);
