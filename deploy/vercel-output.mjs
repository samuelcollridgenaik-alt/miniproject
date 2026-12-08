// Vercel Build Output API v3. Docker continues to serve dist directly.
import { cp, mkdir, writeFile } from "node:fs/promises";

const raw = process.env.COGNIFY_BACKEND_ORIGIN;
let origin;
if (raw) {
  const parsed = new URL(raw);
  if (parsed.protocol !== "https:" || parsed.origin !== raw ||
      [process.env.VERCEL_URL, process.env.VERCEL_PROJECT_PRODUCTION_URL].includes(parsed.host)) {
    throw Error("COGNIFY_BACKEND_ORIGIN must be a distinct HTTPS origin without a trailing slash.");
  }
  origin = parsed.origin;
}
if (process.env.VERCEL_ENV === "production") {
  if (!origin) throw Error("Configure the persistent Cognify backend before production deployment.");
  const response = await fetch(origin + "/api/auth/me", {
    redirect: "error",
    signal: AbortSignal.timeout(12000)
  });
  if (response.status !== 401 || !response.headers.get("cache-control")?.includes("no-store") ||
      (await response.json()).success !== false) throw Error("Cognify backend rejected the readiness check.");
}
const privateHeaders = {"Cache-Control":"private, no-store","Vercel-CDN-Cache-Control":"no-store"};
const api = {src:"^(/api(?:/.*)?)$", headers:privateHeaders};
const routes = [
  origin ? {...api,dest:origin+"$1"} : {...api,status:503},
  {handle:"filesystem"},
  {src:"/.*",dest:"/index.html"}
];
await mkdir(".vercel/output/static",{recursive:true});
await cp("dist",".vercel/output/static",{recursive:true});
await writeFile(".vercel/output/config.json",JSON.stringify({version:3,routes}));
