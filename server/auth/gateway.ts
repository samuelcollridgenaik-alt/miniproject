import { isDeepStrictEqual } from 'node:util';
import type { NextFunction, Request, Response } from 'express';
import { CONFIG } from '../config.js';
import { workspaceContext, type WorkspaceContext } from '../storage/workspace.js';

const origin = process.env.COGNIFY_ORIGIN;
const gatewaySecret = process.env.COGNIFY_GATEWAY_SECRET ?? '';
const authRoutes = new Set([
  'POST /login', 'POST /logout', 'POST /register', 'POST /verify', 'POST /forgot', 'POST /reset',
  'GET /me', 'PATCH /account', 'DELETE /account', 'GET /access/admin', 'GET /access/support',
]);

export function requestAuth(req: Request, path: string, method: string, body?: string) {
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
      'X-Workspace-Owner': req.get('x-workspace-owner') ?? '',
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
    const expectedOwner = req.headers['x-workspace-owner'];
    if (expectedOwner && expectedOwner !== workspace.user.id) return res.status(409).json({error:'Account changed. Refresh your workspace.'});
    res.once('finish', () => {
      // Route templates exclude query strings, document names, IDs and user content.
      const route = typeof req.route?.path === 'string' ? req.route.path : '/unknown';
      const storageChanged = res.statusCode < 400 && workspace.dirty && route.includes('documents');
      const event = {route, method:req.method, status:res.statusCode, providers:workspace.aiEvents ?? [],
        documentBytes:storageChanged ? (workspace.data.documents ?? []).reduce((sum,d) => sum+d.fileSizeBytes,0) : undefined,
        workspaceBytes:storageChanged ? Buffer.byteLength(JSON.stringify(workspace.data)) : undefined};
      void requestAuth(req,'/internal/events','POST',JSON.stringify(event)).then(result => {
        if (!result.ok) console.warn('Operational event could not be saved');
      }).catch(() => console.warn('Operational event service unavailable'));
    });
    const independent = ['chat','preferences','timer','focusSessions'] as const;
    const before = structuredClone(workspace.data);
    const send = res.json.bind(res);
    res.json = (payload: unknown) => {
      if (!workspace.dirty || res.statusCode >= 400) return send(payload);
      void (async () => {
        try {
          const delta = Object.fromEntries(Object.entries(workspace.data).filter(([key,value]) => !isDeepStrictEqual(Reflect.get(before,key),value)));
          const indexJob = res.locals.indexJob ? req.get("x-index-job") : undefined;
          const body = JSON.stringify({revision:workspace.revision,data:delta,indexJob});
          let result = await requestAuth(req, '/internal/workspace', 'PUT', body);
          if (result.status === 409) {
            const latestResponse = await requestAuth(req,'/internal/workspace','GET');
            if (latestResponse.ok) {
              const latest: WorkspaceContext = await latestResponse.json();
              const after = workspace.data;
              // Preserve the read dependencies of learning workflows. Only independent UI changes can be rebased.
              const changed = Object.keys(after).filter(k => !isDeepStrictEqual(Reflect.get(before,k),Reflect.get(after,k)));
              if (latest.user.id === workspace.user.id && changed.every(k => independent.some(i => i === k) && isDeepStrictEqual(Reflect.get(before,k),Reflect.get(latest.data,k)))) {
                for (const k of changed) Reflect.set(latest.data,k,Reflect.get(after,k));
                const rebased = JSON.stringify({revision:latest.revision,data:delta});
                result = await requestAuth(req,'/internal/workspace','PUT',rebased);
              }
            }
          }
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

export async function proxyService(req:Request,res:Response) {
  if (!/^\/(users|entitlements|cases|overview(?:\.csv)?|announcements|audit)(?:\/[a-f0-9-]{36}(?:\/replies)?)?$/.test(req.path)) return res.status(404).json({error:"Route unavailable."});
  try {
    const r=await requestAuth(req,'/api/service'+req.url,req.method, req.method==='GET'?undefined:JSON.stringify(req.body ?? {}));
    if(r.status>=500) return unavailable(res);
    if(r.headers.get('content-type')?.includes('text/csv')) return res.status(r.status).attachment('cognify-operations.csv').type('text/csv').send(await r.text());
    return res.status(r.status).json(await r.json());
  } catch {return unavailable(res);}
}
export async function quota(req:Request,res:Response,next:NextFunction){
  const path=req.path.toLowerCase().replace(/\/$/,'');
  const feature=['/documents/upload','/documents/text'].includes(path)?'upload':'ai';
  if(req.method!=='POST'|| !['/documents/upload','/documents/text','/tutor/ask','/study/summary','/study/quiz','/study/flashcards','/study-plan/generate','/review/content','/models/compare','/evaluation/runs'].includes(path))return next();
  try{
    const r=await requestAuth(req,'/api/service/reserve','POST',JSON.stringify({feature}));
    if(!r.ok)return res.status(r.status).json(await r.json());
    next();
  }catch{return unavailable(res);}
}
