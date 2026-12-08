import type { Request, Response, NextFunction } from "express";
import { requestAuth } from "../auth/gateway.js";

export async function beginIndex(req: Request, res: Response, next: NextFunction) {
  const id = req.get("x-index-job");
  if (!id) return next();
  if (!/^[a-f0-9-]{36}$/i.test(id))
    return res.status(400).json({ error: "Invalid indexing request." });
  const path="/internal/jobs/"+id;
  const job={stage:"extracting",indexed:0,total:0};
  const save=()=>requestAuth(req,path,"PUT",JSON.stringify(job));
  try {
    const result=await save();
    if(!result.ok)return res.status(result.status).json(await result.json());
  } catch {return res.status(503).json({error:"Indexing status unavailable."});}
  res.locals.indexJob=job;
  let pending=Promise.resolve();
  const update=()=>{pending=pending.then(async()=>{if(!(await save()).ok)throw Error();}).catch(()=>console.warn("Index status update failed"));};
  const timer=setInterval(update,3000);
  res.once("close",()=>{
    clearInterval(timer);
    job.stage=res.writableFinished && res.statusCode<400?"complete":"failed";
    update();
  });
  next();
}
export async function readIndex(req:Request,res:Response){
  if(!/^[a-f0-9-]{36}$/i.test(String(req.params.id)))return res.status(404).json({error:"Unknown job."});
  try{
    const r=await requestAuth(req,"/internal/jobs/"+req.params.id,"GET");
    res.status(r.status).json(await r.json());
  }catch{res.status(503).json({error:"Index status unavailable."});}
}
