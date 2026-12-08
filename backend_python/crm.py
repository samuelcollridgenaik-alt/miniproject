import csv
import io
import json
import math
import os
from datetime import timedelta
from typing import Literal
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import Response
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import delete, func, insert, or_, select, update
from config import engine
from models import accounts, announcements, audit, cases, events, replies, sessions, usage

class Form(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

class Message(Form):
    body: str = Field(min_length=1, max_length=4000)

class Notice(Message):
    title: str = Field(min_length=1, max_length=160)

class NewCase(Notice):
    kind: Literal["ticket", "feedback"]

class Triage(Form):
    priority: Literal["low","normal","high"]
    status: Literal["open","in_progress","resolved"]
    assign_to_me: bool = False

class ChangeAccount(Form):
    status: Literal["active","suspended"]
    plan: Literal["standard","plus"]

class Reservation(Form):
    feature: Literal["ai","upload"]

def page_rows(db, stmt, page):
    rows = db.execute(stmt.limit(26).offset((page-1)*25)).mappings().all()
    return {"rows": [dict(row) for row in rows[:25]], "more": len(rows)>25}

prices = json.loads(os.getenv("COGNIFY_MODEL_PRICES") or "{}")
if not isinstance(prices,dict) or any(not isinstance(v,list) or len(v)!=2 or any(type(x) not in (int,float) or not math.isfinite(x) or x<0 for x in v) for v in prices.values()):
    raise RuntimeError("Invalid COGNIFY_MODEL_PRICES")
caps = {plan: {f:int(os.getenv(f"COGNIFY_{plan.upper()}_{f.upper()}_DAILY", n)) for f,n in values}
        for plan,values in (("standard",(("ai",100),("upload",20))),("plus",(("ai",400),("upload",80))))}
if any(n < 0 for plan in caps.values() for n in plan.values()):
    raise RuntimeError("Invalid daily quota")

def make_router(browser, account_for, now):
    router = APIRouter(prefix="/api/service", dependencies=[Depends(browser)])
    def actor(db, req, roles=None, lock=False):
        user=account_for(db,req,lock)
        if (req.headers.get("x-workspace-owner") or user.id)!=user.id:
            raise HTTPException(409,"Account changed. Refresh the page.")
        if roles and user.role not in roles:
            raise HTTPException(403,"Insufficient permissions.")
        return user
    staff=("administrator","support")
    admin=("administrator",)
    def stamp(db,user,action,target=None):
        db.execute(insert(audit).values(id=str(uuid4()),actor=user.id,action=action,target=target,created_at=now()))
    def case_for(db,user,key):
        condition=cases.c.id==key
        if user.role not in staff:
            condition=condition & (cases.c.account_id==user.id)
        record=db.execute(select(cases).where(condition)).mappings().first()
        if not record: raise HTTPException(404,"Case unavailable.")
        return record

    @router.post("/reserve",include_in_schema=False)
    def reserve(req:Request, payload:Reservation):
        with engine.begin() as db:
            user=actor(db,req,lock=True)
            day=now().date().isoformat()
            key=dict(account_id=user.id,day=day,feature=payload.feature)
            count=db.scalar(select(usage.c.hits).filter_by(**key)) or 0
            if count>=caps[user.plan][payload.feature]: raise HTTPException(429,"Daily plan limit reached. Resets at midnight UTC.")
            if count: db.execute(update(usage).filter_by(**key).values(hits=count+1))
            else: db.execute(insert(usage).values(**key,hits=1))
            return {"remaining":caps[user.plan][payload.feature]-count-1}

    @router.get("/entitlements")
    def entitlements(req:Request):
        with engine.connect() as db:
            user=actor(db,req)
            today=now().date().isoformat()
            used=dict(db.execute(select(usage.c.feature,usage.c.hits).where(usage.c.account_id==user.id,usage.c.day==today)).all())
            return {"plan":user.plan,"limits":caps[user.plan],"used":used}

    @router.get("/users/{key}")
    def account_details(key:str,req:Request):
        with engine.connect() as db:
            actor(db,req,admin)
            row=db.execute(select(accounts.c.id,accounts.c.name,accounts.c.email,accounts.c.created_at,accounts.c.role,accounts.c.status,accounts.c.plan).where(accounts.c.id==key)).mappings().first()
            if not row: raise HTTPException(404,"Account unavailable.")
            valid_sessions=db.scalar(select(func.count()).select_from(sessions).where(sessions.c.account_id==key,sessions.c.expires_at>now()))
            activity=db.execute(select(events.c.occurred_at,events.c.kind).where(events.c.account_id==key).order_by(events.c.occurred_at.desc(),events.c.id.desc()).limit(15))
            return {"account":dict(row),"sessions":valid_sessions,"activity":[{"at":at,"kind":kind} for at,kind in activity]}

    @router.get("/users")
    def users(req:Request,page:int=Query(1,ge=1,le=1000000),q:str=Query("",max_length=100),status:Literal["","active","suspended"]="",role:Literal["","student","administrator","support"]=""):
        with engine.connect() as db:
            actor(db,req,admin)
            stmt=select(accounts.c.id,accounts.c.name,accounts.c.email,accounts.c.role,accounts.c.status,accounts.c.plan,accounts.c.created_at)
            if q: stmt=stmt.where(or_(accounts.c.name.contains(q,autoescape=True),accounts.c.email.contains(q,autoescape=True)))
            if status: stmt=stmt.where(accounts.c.status==status)
            if role: stmt=stmt.where(accounts.c.role==role)
            return page_rows(db,stmt.order_by(accounts.c.created_at.desc(),accounts.c.id),page)

    @router.patch("/users/{key}")
    def change(key:str, payload:ChangeAccount, req:Request):
        with engine.begin() as db:
            user=actor(db,req,admin)
            target=db.execute(select(accounts.c.role).where(accounts.c.id==key).with_for_update()).first()
            if not target: raise HTTPException(404,"Account unavailable.")
            if target.role=="administrator": raise HTTPException(403,"Manage administrator accounts from the host.")
            db.execute(update(accounts).where(accounts.c.id==key).values(**payload.model_dump()))
            if payload.status=="suspended": db.execute(delete(sessions).where(sessions.c.account_id==key))
            stamp(db,user,"account."+payload.status+"."+payload.plan,key)
            return {"success":True}

    @router.post("/cases")
    def create_case(req:Request,payload:NewCase):
        with engine.begin() as db:
            user=actor(db,req,lock=True)
            if db.scalar(select(func.count()).select_from(cases).where(cases.c.account_id==user.id,cases.c.created_at>=now()-timedelta(days=1))) >= 30:
                raise HTTPException(429,"Daily case limit reached.")
            key=str(uuid4())
            db.execute(insert(cases).values(id=key,account_id=user.id,kind=payload.kind,subject=payload.title,body=payload.body,status="open",priority="normal",created_at=now()))
            return {"id":key}

    @router.get("/cases")
    def list_cases(req:Request,page:int=Query(1,ge=1,le=1000000)):
        with engine.connect() as db:
            user=actor(db,req)
            stmt=select(cases.c.id,cases.c.kind,cases.c.subject,cases.c.priority,cases.c.status,cases.c.assignee)
            if user.role not in staff: stmt=stmt.where(cases.c.account_id==user.id)
            return page_rows(db,stmt.order_by(cases.c.created_at.desc(),cases.c.id),page)

    @router.get("/cases/{key}")
    def detail(key:str,req:Request):
        with engine.connect() as db:
            user=actor(db,req)
            item=case_for(db,user,key)
            thread=db.execute(select(replies.c.body,replies.c.created_at,accounts.c.name.label("author")).outerjoin(accounts,replies.c.author==accounts.c.id).where(replies.c.case_id==key).order_by(replies.c.created_at,replies.c.id)).mappings().all()
            return {"case":dict(item),"replies":[dict(r) for r in thread]}

    @router.post("/cases/{key}/replies")
    def reply(key:str,payload:Message,req:Request):
        with engine.begin() as db:
            user=actor(db,req,lock=True)
            case_for(db,user,key)
            if db.scalar(select(func.count()).select_from(replies).where(replies.c.author==user.id,replies.c.created_at>=now()-timedelta(days=1)))>=200:
                raise HTTPException(429,"Daily reply limit reached.")
            db.execute(insert(replies).values(id=str(uuid4()),case_id=key,author=user.id,body=payload.body,created_at=now()))
            if user.role in staff: stamp(db,user,"case.reply",key)
            return {"success":True}

    @router.patch("/cases/{key}")
    def triage(key:str,payload:Triage,req:Request):
        with engine.begin() as db:
            user=actor(db,req,staff)
            case_for(db,user,key)
            values=payload.model_dump(exclude={"assign_to_me"})
            if payload.assign_to_me: values["assignee"]=user.id
            db.execute(update(cases).where(cases.c.id==key).values(**values))
            stamp(db,user,"case."+payload.status,key)
            return {"success":True}

    @router.get("/announcements")
    def notices(req:Request,page:int=Query(1,ge=1,le=1000000)):
        with engine.connect() as db:
            actor(db,req)
            return page_rows(db,select(announcements).order_by(announcements.c.created_at.desc(),announcements.c.id),page)

    @router.post("/announcements")
    def publish(req:Request,payload:Notice):
        with engine.begin() as db:
            user=actor(db,req,admin)
            key=str(uuid4())
            db.execute(insert(announcements).values(id=key,**payload.model_dump(),created_at=now()))
            stamp(db,user,"announcement.publish",key)
            return {"id":key}

    @router.get("/audit")
    def logs(req:Request,page:int=Query(1,ge=1,le=1000000)):
        with engine.connect() as db:
            actor(db,req,admin)
            return page_rows(db,select(audit).order_by(audit.c.created_at.desc(),audit.c.id),page)

    @router.get("/overview")
    @router.get("/overview.csv")
    def overview(req:Request):
        with engine.begin() as db:
            user=actor(db,req,admin)
            since=now()-timedelta(days=30)
            count=func.count()
            active=db.scalar(select(func.count(func.distinct(events.c.account_id))).where(events.c.occurred_at>=since,events.c.kind.in_(("feature_request","session_started"))))
            metrics={"Registered accounts":db.scalar(select(count).select_from(accounts)),"Active users (30 days)":active,
                "Registrations (30 days)":db.scalar(select(count).select_from(accounts).where(accounts.c.created_at>=since))}
            previous=since-timedelta(days=30)
            activity=select(events.c.account_id).where(events.c.account_id.is_not(None),events.c.kind.in_(("feature_request","session_started")))
            cohort=activity.where(events.c.occurred_at>=previous,events.c.occurred_at<since).distinct().subquery()
            prior=db.scalar(select(count).select_from(cohort))
            returning=db.scalar(select(count).select_from(cohort).where(cohort.c.account_id.in_(activity.where(events.c.occurred_at>=since))))
            metrics["Prior 30-day active users returning (%)"]=round(100*returning/prior,1) if prior else None
            d=events.c.details
            recent=events.c.occurred_at>=since
            models=db.execute(select(d["model"].as_string(),count,func.sum(d["totalTokens"].as_integer()),func.sum(d["promptTokens"].as_integer()),func.sum(d["completionTokens"].as_integer()),func.count(d["totalTokens"].as_integer())).where(recent,events.c.kind=="ai_request").group_by(d["model"].as_string())).all()
            metrics["AI requests (30 days)"]=sum(row[1] for row in models)
            metrics["Reported tokens (30 days)"]=sum(int(r[2] or 0) for r in models) if any(r[5] for r in models) else None
            metrics["Estimated USD for priced usage (30 days)"]=round(sum((int(r[3] or 0)*prices[r[0]][0]+int(r[4] or 0)*prices[r[0]][1])/1e6 for r in models if r[0] in prices),6) if any(r[0] in prices and (r[3] is not None or r[4] is not None) for r in models) else None
            metrics["HTTP failures (30 days)"]=db.scalar(select(count).select_from(events).where(recent,d["status"].as_integer()>=400))
            metrics["Provider failures (30 days)"]=db.scalar(select(count).select_from(events).where(recent,events.c.kind=="ai_request",d["success"].as_boolean()==False))
            failures=db.execute(select(events.c.occurred_at,d["route"].as_string(),d["status"].as_integer()).where(recent,d["status"].as_integer()>=400).order_by(events.c.occurred_at.desc(),events.c.id.desc()).limit(20))
            recent_errors=[{"at":at,"route":route,"status":status} for at,route,status in failures]
            from models import items,workspaces
            size=items.c.value["fileSizeBytes"].as_integer()
            stored=db.scalar(select(func.sum(size)).where(items.c.collection=="documents"))
            # Existing accounts migrate when first saved. Compute their recorded source sizes as well.
            legacy_sizes=db.scalars(select(func.json_extract(workspaces.c.data,"$.documents[*].fileSizeBytes")).where(func.json_contains_path(workspaces.c.data,"one","$.documents")==1))
            metrics["Document bytes"]=int(stored or 0)+sum(sum(json.loads(v) if isinstance(v,str) else v) for v in legacy_sizes if v)
            adoption=db.execute(select(d["route"].as_string(),count,func.count(func.distinct(events.c.account_id))).where(recent,events.c.kind=="feature_request",d["status"].as_integer()<400).group_by(d["route"].as_string()).order_by(count.desc()).limit(50))
            features=[{"route":route,"requests":n,"users":u} for route,n,u in adoption]
            if req.url.path.endswith(".csv"):
                out=io.StringIO()
                writer=csv.writer(out)
                writer.writerow(["Metric","Value"])
                writer.writerows(metrics.items())
                stamp(db,user,"overview.export")
                return Response(out.getvalue(),media_type="text/csv",headers={"Content-Disposition":"attachment; filename=cognify-operations.csv"})
            return {"metrics":metrics,"features":features,"database":"available","errors":recent_errors}

    return router
