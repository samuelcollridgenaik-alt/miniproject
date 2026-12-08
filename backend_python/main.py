import hashlib
import hmac
import logging
import secrets
import time
from datetime import UTC, datetime, timedelta
from typing import Annotated, Literal
from uuid import uuid4

from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError
from fastapi import BackgroundTasks, Depends, FastAPI, HTTPException, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.concurrency import run_in_threadpool
from pydantic import Field, BaseModel, ConfigDict, EmailStr, StringConstraints
from sqlalchemy import delete, insert, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.dialects.mysql import insert as mysql_insert

from config import engine, web_settings
from mail import Mailer
from models import jobs, items, events, accounts, email_tokens, limits, sessions, workspaces

origin, secure_cookie, gateway_secret = web_settings()
mailer = Mailer(origin)
logger = logging.getLogger("cognify.auth")
app = FastAPI(title="Cognify AI Foundation", docs_url=None, redoc_url=None, openapi_url=None)
hasher = PasswordHasher()
dummy_hash = hasher.hash(secrets.token_urlsafe(32))
cookie_name = "__Host-cognify" if secure_cookie else "cognify"
session_duration = timedelta(days=7)

Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
Password = Annotated[str, StringConstraints(min_length=12, max_length=128)]
PasswordInput = Annotated[str, StringConstraints(min_length=1, max_length=128)]
Token = Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9_-]{43}$")]


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid")


class EmailInput(Input):
    email: EmailStr


class LoginInput(EmailInput):
    password: PasswordInput


class ChangeName(Input):
    name: Name


class ConfirmPassword(Input):
    password: PasswordInput


class EmailAction(Input):
    token: Token
    password: Password


class VerifyEmail(EmailAction):
    name: Name


class WorkspaceUpdate(Input):
    indexJob: Annotated[str, StringConstraints(pattern=r"^[a-fA-F0-9-]{36}$")] | None = None
    revision: int
    data: dict


def now():
    return datetime.now(UTC).replace(tzinfo=None)


def digest(value):
    return hashlib.sha256(value.encode()).hexdigest()


def equal_password(encoded, password):
    try:
        return hasher.verify(encoded, password)
    except VerifyMismatchError:
        return False


def public_user(account):
    return {
        "id": account.id, "name": account.name, "email": account.email,
        "role": account.role, "createdAt": account.created_at.isoformat() + "Z",
    }


def gateway(request: Request):
    supplied = request.headers.get("x-cognify-gateway", "").encode()
    if not hmac.compare_digest(supplied, gateway_secret.encode()):
        raise HTTPException(403, "Request denied.")


def browser(request: Request, _=Depends(gateway)):
    if request.method not in {"GET", "HEAD"} and request.headers.get("origin") != origin:
        raise HTTPException(403, "Request origin denied.")


def session_digest(request):
    token = request.cookies.get(cookie_name, "")
    if len(token) != 43 or not token.isascii():
        raise HTTPException(401, "Sign in required.")
    return digest(token)


def account_for(db, request, lock=False):
    key = session_digest(request)
    statement = select(accounts).join(sessions, sessions.c.account_id == accounts.c.id).where(
        sessions.c.digest == key, sessions.c.expires_at > now()
    )
    if lock:
        statement = statement.with_for_update()
    account = db.execute(statement).first()
    if not account or account.status != 'active':
        raise HTTPException(401, "Sign in required.")
    request.state.account_id = account.id
    return account


def rate_limit(request, action, email=None, maximum=5):
    bucket = int(time.time()) // 900
    scopes = [(f"{action}:ip:{request.headers.get('x-cognify-client', 'unknown')}", 30)]
    if email:
        scopes.append((f"{action}:email:{email}", maximum))
    exceeded = False
    with engine.begin() as db:
        for scope, cap in scopes:
            key = hmac.digest(gateway_secret.encode(), scope.encode(), "sha256").hex()
            conditions = (limits.c.scope == key, limits.c.bucket == bucket)
            values = {"scope": key, "bucket": bucket, "hits": 1}
            db.execute(mysql_insert(limits).values(**values).on_duplicate_key_update(hits=limits.c.hits + 1))
            hits = db.execute(select(limits.c.hits).where(*conditions)).scalar_one()
            exceeded |= hits > cap
    if exceeded:
        raise HTTPException(429, "Too many requests. Try again later.", headers={"Retry-After": str(900 - int(time.time()) % 900)})


def record_event(db, kind, account_id, details):
    db.execute(insert(events).values(id=str(uuid4()), occurred_at=now(), kind=kind, account_id=account_id, details=details))


def record_auth_http(route, method, status, account_id):
    try:
        with engine.begin() as db:
            record_event(db, "auth_request", account_id, {"route": route, "method": method, "status": status})
    except Exception:
        logger.error("Could not persist account request metric")


@app.middleware("http")
async def private_responses(request, call_next):
    response = await call_next(request)
    route = getattr(request.scope.get("route"), "path", "")
    if route.startswith("/api/auth/"):
        await run_in_threadpool(record_auth_http, route, request.method, response.status_code, getattr(request.state, "account_id", None))
    response.headers["Cache-Control"] = "no-store"
    return response


@app.exception_handler(HTTPException)
async def http_error(_request, exc):
    return JSONResponse({"success": False, "error": exc.detail}, status_code=exc.status_code, headers=exc.headers)


@app.exception_handler(RequestValidationError)
async def validation_error(_request, exc):
    fields = sorted({str(error["loc"][-1]) for error in exc.errors()})
    return JSONResponse({"success": False, "error": "Check the submitted fields: " + ", ".join(fields)}, status_code=422)


@app.get("/health")
def health(_=Depends(gateway)):
    with engine.connect() as db:
        db.execute(select(accounts.c.id).limit(1))
    return {"status": "healthy"}


def deliver(email, purpose, token):
    try:
        mailer.send(email, purpose, token)
    except Exception as exc:
        logger.error("SMTP delivery failed (%s)", type(exc).__name__)
        with engine.begin() as db:
            db.execute(delete(email_tokens).where(email_tokens.c.digest == digest(token)))


@app.post("/api/auth/register", status_code=202)
@app.post("/api/auth/forgot", status_code=202)
def request_email(payload: EmailInput, request: Request, background: BackgroundTasks, _=Depends(browser)):
    purpose = "verify" if request.url.path.endswith("/register") else "reset"
    email = payload.email.lower()
    rate_limit(request, purpose, email)
    token = secrets.token_urlsafe(32)
    try:
        with engine.begin() as db:
            account = db.execute(select(accounts.c.id).where(accounts.c.email == email)).scalar_one_or_none()
            if (purpose == "verify" and account is None) or (purpose == "reset" and account is not None):
                existing = db.execute(select(email_tokens.c.digest).where(
                    email_tokens.c.email == email, email_tokens.c.purpose == purpose,
                    email_tokens.c.expires_at > now(),
                )).first()
                # Keep working links valid when another request is made for the same mailbox.
                if not existing:
                    db.execute(delete(email_tokens).where(email_tokens.c.email == email, email_tokens.c.purpose == purpose))
                    db.execute(insert(email_tokens).values(
                        digest=digest(token), email=email, account_id=account, purpose=purpose,
                        expires_at=now() + timedelta(minutes=15),
                    ))
                    record_event(db, "email_requested", account, {"purpose": purpose})
                    background.add_task(deliver, email, purpose, token)
    except IntegrityError:
        pass  # A simultaneous request already created the link.
    return {"success": True}


def consume_token(db, token, purpose):
    conditions = (
        email_tokens.c.digest == digest(token), email_tokens.c.purpose == purpose,
        email_tokens.c.expires_at > now(),
    )
    entry = db.execute(select(email_tokens).where(*conditions)).first()
    if entry is None or db.execute(delete(email_tokens).where(*conditions)).rowcount != 1:
        raise HTTPException(400, "This link is invalid or expired.")
    return entry


@app.post("/api/auth/verify")
def verify(payload: VerifyEmail, request: Request, _=Depends(browser)):
    rate_limit(request, "verify-link")
    password_hash = hasher.hash(payload.password)
    account_id = str(uuid4())
    try:
        with engine.begin() as db:
            entry = consume_token(db, payload.token, "verify")
            db.execute(insert(accounts).values(
                id=account_id, email=entry.email, name=payload.name, password_hash=password_hash,
                role="student", created_at=now(),
            ))
            record_event(db, "account_verified", account_id, {})
            request.state.account_id = account_id
            db.execute(insert(workspaces).values(account_id=account_id, revision=0, data={}))
    except IntegrityError:
        raise HTTPException(400, "This link is invalid or expired.") from None
    return {"success": True}


@app.post("/api/auth/reset")
def reset(payload: EmailAction, request: Request, _=Depends(browser)):
    rate_limit(request, "reset-link")
    password_hash = hasher.hash(payload.password)
    with engine.begin() as db:
        token = db.execute(select(email_tokens.c.account_id).where(
            email_tokens.c.digest == digest(payload.token), email_tokens.c.purpose == "reset",
        )).scalar_one_or_none()
        if token is None or not db.execute(select(accounts.c.id).where(accounts.c.id == token).with_for_update()).first():
            raise HTTPException(400, "This link is invalid or expired.")
        entry = consume_token(db, payload.token, "reset")
        db.execute(update(accounts).where(accounts.c.id == entry.account_id).values(password_hash=password_hash))
        db.execute(delete(sessions).where(sessions.c.account_id == entry.account_id))
    return {"success": True}


@app.post("/api/auth/login")
def login(payload: LoginInput, request: Request, response: Response, _=Depends(browser)):
    email = payload.email.lower()
    rate_limit(request, "login", email, maximum=8)
    with engine.connect() as db:
        account = db.execute(select(accounts).where(accounts.c.email == email)).first()
    if not equal_password(account.password_hash if account else dummy_hash, payload.password) or not account:
        raise HTTPException(401, "Email or password is incorrect.")
    token = secrets.token_urlsafe(32)
    with engine.begin() as db:
        current = db.execute(select(accounts).where(accounts.c.id == account.id).with_for_update()).first()
        if not current or current.status != 'active' or current.password_hash != account.password_hash:
            raise HTTPException(401, "Email or password is incorrect.")
        previous = request.cookies.get(cookie_name)
        if previous and len(previous) == 43 and previous.isascii():
            db.execute(delete(sessions).where(sessions.c.digest == digest(previous), sessions.c.account_id == current.id))
        db.execute(insert(sessions).values(
            digest=digest(token), account_id=current.id, expires_at=now() + session_duration,
        ))
        record_event(db, "session_started", current.id, {})
        request.state.account_id = current.id
    response.set_cookie(cookie_name, token, max_age=int(session_duration.total_seconds()),
                        secure=secure_cookie, httponly=True, samesite="lax", path="/")
    return {"success": True, "user": public_user(current)}


def clear_cookie(response):
    response.delete_cookie(cookie_name, secure=secure_cookie, httponly=True, samesite="lax", path="/")


@app.post("/api/auth/logout")
def logout(request: Request, response: Response, _=Depends(browser)):
    try:
        key = session_digest(request)
    except HTTPException:
        key = None
    if key:
        with engine.begin() as db:
            owner = db.scalar(select(sessions.c.account_id).where(sessions.c.digest == key))
            db.execute(delete(sessions).where(sessions.c.digest == key))
            if owner:
                record_event(db, "session_ended", owner, {})
                request.state.account_id = owner
    clear_cookie(response)
    return {"success": True}


@app.get("/api/auth/me")
def me(request: Request, _=Depends(browser)):
    with engine.connect() as db:
        return {"success": True, "user": public_user(account_for(db, request))}


@app.patch("/api/auth/account")
def change_name(payload: ChangeName, request: Request, _=Depends(browser)):
    with engine.begin() as db:
        account = account_for(db, request, lock=True)
        db.execute(update(accounts).where(accounts.c.id == account.id).values(name=payload.name))
        return {"success": True, "user": {**public_user(account), "name": payload.name}}


@app.delete("/api/auth/account")
def delete_account(payload: ConfirmPassword, request: Request, response: Response, _=Depends(browser)):
    rate_limit(request, "delete-account")
    with engine.begin() as db:
        account = account_for(db, request, lock=True)
        if not equal_password(account.password_hash, payload.password):
            raise HTTPException(403, "Password is incorrect.")
        db.execute(delete(email_tokens).where(email_tokens.c.email == account.email))
        db.execute(delete(accounts).where(accounts.c.id == account.id))
        request.state.account_id = None
    clear_cookie(response)
    return {"success": True}


@app.get("/api/auth/access/{area}")
def access(area: Literal["admin", "support"], request: Request, _=Depends(browser)):
    allowed = ("administrator",) if area == "admin" else ("administrator", "support")
    with engine.connect() as db:
        account = account_for(db, request)
        if account.role not in allowed:
            raise HTTPException(403, "Insufficient permissions.")
    return {"success": True}


@app.get("/internal/workspace")
def load_workspace(request: Request, _=Depends(gateway)):
    with engine.connect() as db:
        account = account_for(db, request)
        workspace = db.execute(select(workspaces).where(workspaces.c.account_id == account.id).with_for_update(read=True)).one()
        data = dict(workspace.data)
        for row in db.execute(select(items.c.collection, items.c.value).where(items.c.account_id==account.id).order_by(items.c.collection,items.c.position)):
            data.setdefault(row.collection, []).append(row.value)
        return {"user": public_user(account), "revision": workspace.revision, "data": data}


@app.put("/internal/workspace")
def save_workspace(payload: WorkspaceUpdate, request: Request, _=Depends(gateway)):
    with engine.begin() as db:
        account = account_for(db, request, lock=True)
        current = db.execute(select(workspaces).where(workspaces.c.account_id==account.id).with_for_update()).one()
        if current.revision != payload.revision:
            raise HTTPException(409, "Workspace changed during this request. Please retry.")
        stored = dict(current.data)
        # Lazily migrate legacy arrays in the same transaction as the version check.
        stored.update(payload.data)
        for name, values in list(stored.items()):
            if not isinstance(values,list): continue
            match=(items.c.account_id==account.id,items.c.collection==name)
            prior=dict(db.execute(select(items.c.position,items.c.value).where(*match)).all())
            db.execute(delete(items).where(*match,items.c.position>=len(values)))
            for pos,value in enumerate(values):
                if pos not in prior:
                    db.execute(insert(items).values(account_id=account.id,collection=name,position=pos,value=value))
                elif prior[pos]!=value:
                    db.execute(update(items).where(*match,items.c.position==pos).values(value=value))
            del stored[name]
        changed = db.execute(update(workspaces).where(
            workspaces.c.account_id == account.id, workspaces.c.revision == payload.revision,
        ).values(revision=payload.revision + 1, data=stored))
        if changed.rowcount != 1:
            raise HTTPException(409, "Workspace changed during this request. Please retry.")
        if payload.indexJob:
            document = payload.data["documents"][0]
            count = document["totalChunks"]
            db.execute(update(jobs).where(jobs.c.account_id==account.id,jobs.c.job_id==payload.indexJob).values(data={"stage":"complete","total":count,"indexed":count},updated_at=now()))
    return {"success": True}


class ProviderMetric(Input):
    provider: Literal["gemini", "gemini-lite", "groq", "cognify-curriculum"]
    model: Annotated[str, StringConstraints(max_length=100)]
    success: bool
    latencyMs: int = Field(ge=0)
    promptTokens: int | None = Field(default=None, ge=0)
    completionTokens: int | None = Field(default=None, ge=0)
    totalTokens: int | None = Field(default=None, ge=0)


class FeatureMetric(Input):
    route: Annotated[str, StringConstraints(pattern=r"^[/a-zA-Z0-9:_-]{1,100}$")]
    method: Literal["GET", "POST", "PATCH", "PUT", "DELETE", "HEAD"]
    status: int = Field(ge=100, le=599)
    providers: list[ProviderMetric] = Field(default_factory=list, max_length=1024)
    documentBytes: int | None = Field(default=None, ge=0)
    workspaceBytes: int | None = Field(default=None, ge=0)


@app.post("/internal/events")
def feature_event(payload: FeatureMetric, request: Request, _=Depends(gateway)):
    with engine.begin() as db:
        owner = account_for(db, request).id
        record_event(db, "feature_request", owner, payload.model_dump(exclude={"providers"}, exclude_none=True))
        for metric in payload.providers:
            record_event(db, "ai_request", owner, metric.model_dump(exclude_none=True))
    return {"success": True}

from crm import make_router
app.include_router(make_router(browser, account_for, now))

class JobProgress(Input):
    stage: Literal["extracting","indexing","saving","complete","failed"]
    indexed: int = Field(ge=0)
    total: int = Field(ge=0)

@app.put("/internal/jobs/{key}")
def track_job(key: str, payload:JobProgress, request:Request, _=Depends(gateway)):
    with engine.begin() as db:
        user=account_for(db,request,lock=True)
        where=(jobs.c.account_id==user.id,jobs.c.job_id==key)
        if payload.stage=="extracting":
            if db.scalar(select(jobs.c.job_id).where(*where)): raise HTTPException(409,"Index job already exists.")
            db.execute(insert(jobs).values(account_id=user.id,job_id=key,data=payload.model_dump(),updated_at=now()))
        else:
            db.execute(update(jobs).where(*where,jobs.c.data["stage"].as_string().not_in(("complete","failed"))).values(data=payload.model_dump(),updated_at=now()))
        return {"success":True}

@app.get("/internal/jobs/{key}")
def get_job(key:str,request:Request,_=Depends(gateway)):
    with engine.connect() as db:
        owner=account_for(db,request)
        row=db.execute(select(jobs).where(jobs.c.account_id==owner.id,jobs.c.job_id==key)).first()
        if not row: raise HTTPException(404,"Indexing status unavailable.")
        if row.data["stage"] not in ("complete","failed") and row.updated_at<now()-timedelta(minutes=30):
            return {**row.data,"stage":"failed"}
        return row.data
