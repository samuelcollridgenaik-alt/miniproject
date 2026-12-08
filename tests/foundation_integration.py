"""Exercise the real gateway, FastAPI, MySQL and SMTP stack created by Compose."""
from academic_integration import before_restart, after_restart
import http.cookiejar
import json
import os
import re
import secrets
import subprocess
import time
import urllib.error
import urllib.request
from uuid import uuid4

BASE = os.getenv("COGNIFY_ORIGIN", "http://localhost:3000")
MAIL = "http://localhost:8025"
PASSWORD = secrets.token_urlsafe(20)
NEW_PASSWORD = secrets.token_urlsafe(20)
RUN = secrets.token_hex(6)


class Client:
    def __init__(self):
        self.jar = http.cookiejar.CookieJar()
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.jar))

    def call(self, path, method="GET", data=None, status=200, headers=None):
        url = path if path.startswith("http") else BASE + path
        request = urllib.request.Request(
            url, method=method, data=data if isinstance(data, bytes) or data is None else json.dumps(data).encode(),
            headers={"Origin": BASE, "Content-Type": "application/json", **(headers or {})},
        )
        try:
            response = self.opener.open(request, timeout=30)
        except urllib.error.HTTPError as exc:
            response = exc
        with response:
            content = response.read()
            assert response.status == status, (method, path, response.status, content)
            return json.loads(content)


def token_for(email, action):
    for _ in range(40):
        inbox = Client().call(MAIL + "/api/v1/messages")["messages"]
        for message in inbox:
            if any(recipient["Address"] == email for recipient in message["To"]):
                details = Client().call(MAIL + "/api/v1/message/" + message["ID"])
                match = re.search(r"#" + action + r"=([A-Za-z0-9_-]{43})", details["Text"])
                if match:
                    return match.group(1)
        time.sleep(0.25)
    raise AssertionError(f"No {action} email received")


def registered(client, label):
    email = f"{label}-{RUN}@example.com"
    client.call("/api/auth/register", "POST", {"email": email}, 202)
    client.call("/api/auth/login", "POST", {"email": email, "password": PASSWORD}, 401)
    token = token_for(email, "verify")
    details = {"token": token, "name": label.title(), "password": PASSWORD}
    client.call("/api/auth/verify", "POST", details)
    client.call("/api/auth/verify", "POST", details, 400)
    result = client.call("/api/auth/login", "POST", {"email": email, "password": PASSWORD})
    cookie = next(iter(client.jar))
    assert cookie.has_nonstandard_attr("HttpOnly")
    assert result["user"]["role"] == "student"
    assert "password" not in result["user"] and "token" not in result
    return email, result["user"]["id"]


def compose(*args):
    subprocess.run(["docker", "compose", *args], check=True)


def main():
    alice = Client()
    bob = Client()
    alice.call("/api/documents", status=401, headers={"x-user-id": "usr_default_samuel"})
    alice.call("/api/auth/register", "POST", {"email": "origin@example.com"}, 403,
               headers={"Origin": "https://other.example"})
    email, alice_id = registered(alice, "alice")
    bob_email, bob_id = registered(bob, "bob")
    compose("exec", "-T", "auth", "python", "-c",
            "import sys; from config import engine; from models import accounts; "
            "from sqlalchemy import select; from argon2 import extract_parameters, Type; "
            "db = engine.connect(); value = db.scalar(select(accounts.c.password_hash).where(accounts.c.id == sys.argv[1])); "
            "assert extract_parameters(value).type == Type.ID", alice_id)
    alice.call("/api/auth/access/admin", status=403)
    alice.call("/api/auth/access/support", status=403)
    Client().call("/api/service/overview",status=401)
    alice.call("/api/service/users",status=403)
    ticket=alice.call("/api/service/cases","POST",{"title":"Help with access","body":"I need assistance.","kind":"ticket"})["id"]
    bob.call("/api/service/cases/"+ticket,status=404)
    bob.call("/api/service/cases/"+ticket+"/replies","POST",{"body":"Reply"},404)
    compose("exec", "-T", "auth", "python", "manage.py", "set-role", email, "administrator")
    compose("exec", "-T", "auth", "python", "manage.py", "set-role", bob_email, "support")
    alice.call("/api/auth/access/admin")
    bob.call("/api/auth/access/support")
    bob.call("/api/auth/access/admin", status=403)

    job_id=str(uuid4())
    document = alice.call("/api/documents/text", "POST", {
        "title": "Private study notes",
        "text": "Cognify integration test notes about SQL isolation and transaction consistency.",
    }, headers={"X-Index-Job":job_id})["document"]
    assert bob.call("/api/documents", headers={"x-user-id": alice_id})["documents"] == []
    bob.call("/api/documents/" + document["id"], "DELETE", status=404)
    bob.call("/api/service/users",status=403)
    bob.call("/api/service/cases/"+ticket,"PATCH",{"priority":"high","status":"resolved","assign_to_me":True})
    bob.call("/api/service/cases/"+ticket+"/replies","POST",{"body":"Resolved."})
    assert alice.call("/api/service/cases/"+ticket)["replies"][0]["body"]=="Resolved."
    bob.call("/api/service/announcements","POST",{"title":"Update","body":"News"},403)
    alice.call("/api/service/announcements","POST",{"title":"Update","body":"News"})
    assert bob.call("/api/service/announcements")["rows"][0]["title"]=="Update"
    assert alice.call("/api/service/users?q="+bob_email)["rows"][0]["id"]==bob_id
    alice.call("/api/service/users/"+bob_id,"PATCH",{"status":"suspended","plan":"plus"})
    bob.call("/api/auth/me",status=401)
    bob.call("/api/auth/login","POST",{"email":bob_email,"password":PASSWORD},401)
    alice.call("/api/service/users/"+bob_id,"PATCH",{"status":"active","plan":"plus"})
    bob.call("/api/auth/login","POST",{"email":bob_email,"password":PASSWORD})
    assert alice.call("/api/service/audit")["rows"]
    academic_state = before_restart(alice,bob)
    assert alice.call("/api/service/users/"+bob_id)["sessions"]==1
    bob.call("/api/service/users/"+alice_id,status=403)
    plan=bob.call("/api/service/entitlements")
    assert plan["plan"]=="plus" and plan["limits"]["upload"]>0
    metrics=alice.call("/api/service/overview")["metrics"]
    assert metrics["Registered accounts"]==2 and metrics["AI requests (30 days)"]>=1 and metrics["Document bytes"]>0
    assert metrics["HTTP failures (30 days)"]>0
    with alice.opener.open(BASE+"/api/service/overview.csv") as export:
        csv=export.read()
        assert b"Registered accounts,2" in csv and bob_email.encode() not in csv
    compose("restart", "auth", "web")
    compose("--profile", "dev", "up", "-d", "--wait")
    assert alice.call("/api/auth/me")["user"]["id"] == alice_id
    assert any(d["id"] == document["id"] for d in alice.call("/api/documents")["documents"])
    assert alice.call("/api/documents/progress/"+job_id)["stage"]=="complete"
    bob.call("/api/documents/progress/"+job_id,status=404)
    after_restart(alice,academic_state)

    alice.call("/api/auth/account", "PATCH", {"name": "Updated Name"})
    assert alice.call("/api/auth/me")["user"]["name"] == "Updated Name"
    alice.call("/api/auth/forgot", "POST", {"email": email}, 202)
    reset = token_for(email, "reset")
    payload = {"token": reset, "password": NEW_PASSWORD}
    alice.call("/api/auth/reset", "POST", payload)
    alice.call("/api/auth/reset", "POST", payload, 400)
    alice.call("/api/auth/me", status=401)
    alice.call("/api/auth/login", "POST", {"email": email, "password": PASSWORD}, 401)
    alice.call("/api/auth/login", "POST", {"email": email, "password": NEW_PASSWORD})
    alice.call("/api/auth/logout", "POST")
    alice.call("/api/auth/me", status=401)
    alice.call("/api/auth/login", "POST", {"email": email, "password": NEW_PASSWORD})
    compose("exec", "-T", "auth", "python", "-c",
            "import sys; from config import engine; from models import events; from sqlalchemy import select; "
            "rows=engine.connect().execute(select(events.c.kind,events.c.details).where(events.c.account_id==sys.argv[1])).all(); "
            "assert {'account_verified','session_started','session_ended','feature_request','ai_request'} <= {r.kind for r in rows}; "
            "assert any(r.kind=='feature_request' and r.details.get('documentBytes',0)>0 for r in rows); "
            "assert all(r.details == {'purpose':'reset'} or r.details == {'purpose':'verify'} for r in rows if r.kind=='email_requested'); "
            "assert all(set(r.details) <= {'route','method','status','documentBytes','workspaceBytes','provider','model','success','latencyMs','promptTokens','completionTokens','totalTokens'} for r in rows if r.kind!='email_requested')",
            alice_id)
    if os.getenv("COGNIFY_RESTORE_DRILL") == "1":
        subprocess.run(["bash","tests/restore-drill.sh"],check=True)
    alice.call("/api/auth/account", "DELETE", {"password": NEW_PASSWORD})
    alice.call("/api/auth/me", status=401)
    alice.call("/api/auth/login", "POST", {"email": email, "password": NEW_PASSWORD}, 401)
    compose("exec", "-T", "auth", "python", "-c",
            "import sys; from config import engine; from models import workspaces; "
            "from sqlalchemy import select; "
            "db = engine.connect(); "
            "assert db.execute(select(workspaces.c.account_id).where(workspaces.c.account_id == sys.argv[1])).first() is None",
            alice_id)
    # Exhaust the actual plan allocation with rejected files. Admission consumes a slot before parsing.
    for _ in range(plan["limits"]["upload"]-plan["used"].get("upload",0)):
        bob.call("/api/documents/text","POST",{},400)
    bob.call("/api/documents/text","POST",{},429)
    for attempt in range(9):
        Client().call("/api/auth/login", "POST", {"email": f"unknown-{RUN}@example.com", "password": PASSWORD},
                      401 if attempt < 8 else 429)
    bob.call("/api/auth/account", "DELETE", {"password": PASSWORD})
    print("Passed: SMTP registration, sessions, roles, origin checks, isolation, restart persistence, reset, deletion and rate limits.")


if __name__ == "__main__":
    main()
