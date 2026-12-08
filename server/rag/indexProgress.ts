import type { Request, Response, NextFunction } from "express";
import { currentWorkspace } from "../storage/workspace.js";

interface Job {
  stage: "extracting" | "indexing" | "saving" | "complete" | "failed";
  indexed: number;
  total: number;
}
const jobs = new Map<string, Job>();
function jobKey(id: string) {
  return currentWorkspace().user.id + "/" + id;
}
export function beginIndex(req: Request, res: Response, next: NextFunction) {
  const id = req.get("x-index-job");
  if (!id) return next();
  if (!/^[a-f0-9-]{36}$/i.test(id))
    return res.status(400).json({ error: "Invalid indexing request." });
  const key = jobKey(id);
  if (jobs.has(key))
    return res.status(409).json({ error: "Indexing request already exists." });
  const job: Job = { stage: "extracting", indexed: 0, total: 0 };
  jobs.set(key, job);
  res.locals.indexJob = job;
  const finish = () => {
    job.stage =
      res.writableFinished && res.statusCode < 400 ? "complete" : "failed";
    setTimeout(() => jobs.delete(key), 60000).unref();
  };
  res.once("close", finish);
  next();
}
export function readIndex(req: Request, res: Response) {
  const job = jobs.get(jobKey(String(req.params.id)));
  if (!job)
    return res.status(404).json({ error: "Indexing status unavailable." });
  res.json(job);
}
