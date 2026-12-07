import type { NextFunction, Request, Response } from 'express';
import { CONFIG } from '../config.js';
import { workspaceContext, type WorkspaceContext } from '../storage/workspace.js';

const origin = process.env.COGNIFY_ORIGIN;
const gatewaySecret = process.env.COGNIFY_GATEWAY_SECRET ?? '';
const authRoutes = new Set([
  'POST /login', 'POST /logout', 'POST /register', 'POST /verify', 'POST /forgot', 'POST /reset',
  'GET /me', 'PATCH /account', 'DELETE /account', 'GET /access/admin', 'GET /access/support',
]);

function requestAuth(req: Request, path: string, method: string, body?: string) {
  if (!origin || gatewaySecret.length < 32) throw new Error('Authentication gateway is unconfigured.');
  return fetch(new URL(path, CONFIG.pythonBackend.url), {
    method,
    body,
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
    headers: {
      'Content-Type': 'application/json',
      Cookie: req.headers.cookie ?? '',
      Origin: req.headers.origin ?? '',
      'X-Cognify-Gateway': gatewaySecret,
      'X-Cognify-Client': req.ip ?? 'unknown',
    },
  });
}

export function checkOrigin(req: Request, res: Response, next: NextFunction) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET' && req.method !== 'HEAD' && (!origin || req.headers.origin !== origin)) {
    return res.status(403).json({ success: false, error: 'Request origin denied.' });
  }
  next();
}

function relayHeaders(upstream: globalThis.Response, res: Response) {
  const retryAfter = upstream.headers.get('retry-after');
  if (retryAfter) res.setHeader('Retry-After', retryAfter);
}

export async function proxyAuth(req: Request, res: Response) {
  if (!authRoutes.has(`${req.method} ${req.path}`)) {
    return res.status(404).json({ success: false, error: 'Authentication route not found.' });
  }
  try {
    const result = await requestAuth(
      req, `/api/auth${req.path}`, req.method,
      req.method === 'GET' ? undefined : JSON.stringify(req.body ?? {}),
    );
    relayHeaders(result, res);
    if (result.status >= 500) return unavailable(res);
    const payload = await result.json();
    const cookies = result.headers.getSetCookie();
    if (cookies.length) res.setHeader('Set-Cookie', cookies);
    return res.status(result.status).json(payload);
  } catch {
    return unavailable(res);
  }
}

function unavailable(res: Response) {
  return res.status(503).json({ success: false, error: 'Account service unavailable.' });
}

export async function loadWorkspace(req: Request, res: Response, next: NextFunction) {
  try {
    const upstream = await requestAuth(req, '/internal/workspace', 'GET');
    if (upstream.status === 401) {
      return res.status(401).json({ success: false, error: 'Sign in required.' });
    }
    if (!upstream.ok) return unavailable(res);
    const workspace: WorkspaceContext = await upstream.json();
    const send = res.json.bind(res);
    res.json = (payload: unknown) => {
      if (!workspace.dirty || res.statusCode >= 400) return send(payload);
      void (async () => {
        try {
          const body = JSON.stringify({ revision: workspace.revision, data: workspace.data });
          if (Buffer.byteLength(body) > 12 * 1024 * 1024) {
            res.status(413);
            send({ success: false, error: 'Workspace storage limit reached. Remove unused documents to free space.' });
            return;
          }
          const result = await requestAuth(req, '/internal/workspace', 'PUT', body);
          if (result.ok) send(payload);
          else if (result.status === 409 || result.status === 401) {
            const error = await result.json();
            res.status(result.status);
            send(error);
          } else {
            res.status(503);
            send({ success: false, error: 'Workspace could not be saved.' });
          }
        } catch {
          res.status(503);
          send({ success: false, error: 'Workspace could not be saved.' });
        }
      })();
      return res;
    };
    workspaceContext.run(workspace, next);
  } catch {
    return unavailable(res);
  }
}
