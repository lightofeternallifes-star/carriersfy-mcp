import { Router, type Request, type Response } from "express";
import {
  createOAuthHandlers,
  type OAuthDeps,
  type OAuthRequest,
  type OAuthResponse,
} from "./server.js";

/**
 * Adaptador Express (Node) del servidor de autorización OAuth 2.1.
 *
 * La lógica vive en `createOAuthHandlers` (server.ts), neutra de
 * plataforma; aquí solo se traduce: Request de Express → `OAuthRequest`,
 * `OAuthResponse` → res de Express. El Worker de Cloudflare usa el
 * adaptador Fetch equivalente en `src/worker.ts`.
 */

function toOAuthRequest(req: Request): OAuthRequest {
  const query: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(req.query)) {
    const first = Array.isArray(v) ? v[0] : v;
    query[k] = typeof first === "string" ? first : undefined;
  }
  return {
    query,
    body: (req.body ?? {}) as Record<string, unknown>,
    header: (name: string) => req.header(name),
  };
}

function applyOAuthResponse(res: Response, out: OAuthResponse): void {
  if (out.kind === "json") {
    res.status(out.status).json(out.body);
  } else if (out.kind === "html") {
    res.status(out.status).send(out.body);
  } else {
    res.redirect(out.status, out.location);
  }
}

export function createOAuthRouter(deps: OAuthDeps): Router {
  const router = Router();
  for (const route of createOAuthHandlers(deps)) {
    const fn = async (req: Request, res: Response) => {
      try {
        applyOAuthResponse(res, await route.handler(toOAuthRequest(req)));
      } catch (err) {
        console.error("Error atendiendo ruta OAuth:", err);
        if (!res.headersSent) {
          res.status(500).json({ error: "server_error" });
        }
      }
    };
    if (route.method === "GET") router.get(route.path, fn);
    else router.post(route.path, fn);
  }
  return router;
}
