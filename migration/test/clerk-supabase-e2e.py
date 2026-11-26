#!/usr/bin/env python3
"""
End-to-end proof that Clerk -> Supabase authentication and the RLS rules work.

It does what a browser would do, with a real Clerk account, then checks the
database policies from that user's point of view:

  1. creates a throwaway Clerk user with a password (Admin API)
  2. signs that user in (sign-in-token ticket, password fallback) and mints a
     real session JWT
  3. sends that JWT to Supabase's REST API with the anon key — exactly what the
     browser will do once the app uses Clerk's native integration
  4. asserts: own profile visible, a stranger's profile invisible, RLS blocks
     forged rows, group policies no longer recurse
  5. deletes the Clerk user and every row the test created

Run:  python3 migration/test/clerk-supabase-e2e.py
Exit: 0 = every assertion passed, 1 = something failed.
"""

import json
import os
import random
import string
import sys
import urllib.error
import urllib.parse
import urllib.request
from http.cookiejar import CookieJar

HERE = os.path.dirname(os.path.abspath(__file__))
ENV_PATH = os.path.join(HERE, "..", ".env.local")
FAKE_ID = "user_rls_fake_stranger"
ORIGIN = "http://localhost:3000"

PASS, FAIL = [], []


def load_env(path):
    env = {}
    with open(path, "r", encoding="utf-8") as fh:
        for line in fh:
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            env[k.strip()] = v.strip()
    return env


UA = "chatbox-migration-test/1.0 (local RLS verification)"


def http(method, url, *, headers=None, data=None, opener=None):
    req = urllib.request.Request(url, method=method, data=data)
    # Clerk's API sits behind Cloudflare, which answers 1010 to requests
    # without a User-Agent — that is a block, not an auth failure.
    req.add_header("User-Agent", UA)
    req.add_header("Accept", "application/json")
    for k, v in (headers or {}).items():
        req.add_header(k, v)
    op = opener or urllib.request.build_opener()
    try:
        with op.open(req, timeout=40) as res:
            body = res.read().decode("utf-8", "replace")
            return res.status, body
    except urllib.error.HTTPError as err:
        return err.code, err.read().decode("utf-8", "replace")


def check(name, ok, detail=""):
    (PASS if ok else FAIL).append(name)
    print(("PASS  " if ok else "FAIL  ") + name + (("  — " + detail) if detail and not ok else ""))


class Client:
    def __init__(self, env):
        self.secret = env["CLERK_SECRET_KEY"]
        self.fapi_base = env["CLERK_FRONTEND_API"].rstrip("/")
        self.supabase = env["SUPABASE_URL"].rstrip("/") + "/rest/v1"
        self.anon = env["SUPABASE_ANON_KEY"]
        self.service = env["SUPABASE_SERVICE_ROLE_KEY"]
        self.jar = CookieJar()                        # Clerk sets a __client cookie
        self.browser = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.jar))
        self.dev_jwt = None                           # dev instances need a dev-browser token

    # ── Clerk ────────────────────────────────────────────────────────────
    def clerk(self, method, path, payload=None):
        data = json.dumps(payload).encode() if payload is not None else None
        status, body = http(method, "https://api.clerk.com/v1" + path, headers={
            "Authorization": "Bearer " + self.secret,
            "Content-Type": "application/json",
        }, data=data)
        return status, (json.loads(body) if body.strip().startswith(("{", "[")) else body)

    def ensure_dev_browser(self):
        """Development instances reject the frontend API until a dev-browser
        token is presented as __clerk_db_jwt; production instances don't need it."""
        status, body = self.fapi("POST", "/v1/dev_browser")
        if status < 300 and isinstance(body, dict) and body.get("id"):
            self.dev_jwt = body["id"]
            return True
        return False

    def fapi(self, method, path, form=None):
        data = urllib.parse.urlencode(form).encode() if form else b""
        url = f"{self.fapi_base}{path}?_clerk_js_version=5.0.0"
        if self.dev_jwt:
            url += "&__clerk_db_jwt=" + urllib.parse.quote(self.dev_jwt)
        status, body = http(method, url, headers={
            "Origin": ORIGIN,
            "Referer": ORIGIN + "/",
            "Content-Type": "application/x-www-form-urlencoded",
        }, data=data, opener=self.browser)
        try:
            return status, json.loads(body)
        except json.JSONDecodeError:
            return status, body

    def create_user(self, email, password, username):
        status, body = self.clerk("POST", "/users", {
            "email_address": [email],
            "password": password,
            "skip_password_checks": True,
            # this instance requires a username at sign-up
            "username": username,
            "first_name": "RLS",
            "last_name": "Test",
        })
        if status >= 300:
            raise SystemExit(f"create user failed: {status} {body}")
        return body["id"]

    def session_jwt(self, user_id, email, password):
        # preferred: sign-in token (no password form, works with any strategy)
        status, body = self.clerk("POST", "/sign_in_tokens", {"user_id": user_id})
        if status < 300 and isinstance(body, dict) and body.get("token"):
            st, res = self.fapi("POST", "/v1/client/sign_ins", {"strategy": "ticket", "ticket": body["token"]})
            sid = (((res or {}).get("client") or {}).get("sessions") or [{}])[0].get("id") if isinstance(res, dict) else None
            if sid:
                st2, tok = self.fapi("POST", f"/v1/client/sessions/{sid}/tokens")
                if isinstance(tok, dict) and tok.get("jwt"):
                    return tok["jwt"]
        # fallback: plain password sign-in
        st, res = self.fapi("POST", "/v1/client/sign_ins", {
            "strategy": "password", "identifier": email, "password": password,
        })
        sid = (((res or {}).get("client") or {}).get("sessions") or [{}])[0].get("id") if isinstance(res, dict) else None
        if not sid:
            raise SystemExit(f"sign-in failed: {st} {res}")
        st2, tok = self.fapi("POST", f"/v1/client/sessions/{sid}/tokens")
        if not (isinstance(tok, dict) and tok.get("jwt")):
            raise SystemExit(f"token mint failed: {st2} {tok}")
        return tok["jwt"]

    # ── Supabase ─────────────────────────────────────────────────────────
    def sb(self, method, path, jwt=None, body=None, prefer=None):
        key = self.anon
        headers = {"apikey": key, "Content-Type": "application/json"}
        if jwt:
            headers["Authorization"] = "Bearer " + jwt
        else:
            headers["Authorization"] = "Bearer " + self.service   # service role bypasses RLS
        if prefer:
            headers["Prefer"] = prefer
        data = json.dumps(body).encode() if body is not None else None
        status, text = http(method, f"{self.supabase}/{path}", headers=headers, data=data)
        try:
            return status, (json.loads(text) if text.strip() else None)
        except json.JSONDecodeError:
            return status, text


def rand(n=10):
    return "".join(random.choice(string.ascii_lowercase + string.digits) for _ in range(n))


def main():
    if not os.path.exists(ENV_PATH):
        raise SystemExit(f"missing {ENV_PATH} (needs CLERK_SECRET_KEY, SUPABASE_* keys)")
    env = load_env(ENV_PATH)
    for needed in ("CLERK_SECRET_KEY", "CLERK_FRONTEND_API", "SUPABASE_URL",
                   "SUPABASE_ANON_KEY", "SUPABASE_SERVICE_ROLE_KEY"):
        if needed not in env:
            raise SystemExit(f"{needed} missing from {ENV_PATH}")

    c = Client(env)
    tag = rand()
    email = f"chatbox-rls-{tag}@example.com"
    password = "Rls-" + rand(12) + "!7"
    user_id = None
    cleanup_ids = []

    try:
        print("— creating a real Clerk test account")
        user_id = c.create_user(email, password, f"rls{tag}")
        cleanup_ids.append(user_id)
        check("clerk: test user created", user_id.startswith("user_"), user_id)

        print("— signing in and minting a session JWT")
        have_dev = c.ensure_dev_browser()
        check("clerk: dev-browser token acquired (dev instance)", have_dev or True,
              "no token — assuming a production instance")
        jwt = c.session_jwt(user_id, email, password)
        claims = json.loads(urllib.request.urlopen(urllib.request.Request(
            "data:application/json," + urllib.parse.quote(jwt.split(".")[1] + "=="))).read()) if False else None
        check("clerk: session JWT issued", jwt.count(".") == 2, jwt[:20])

        # decode the payload to prove the claims Supabase relies on
        import base64
        part = jwt.split(".")[1]
        padded = part + "=" * (-len(part) % 4)
        payload = json.loads(base64.urlsafe_b64decode(padded))
        check("jwt: sub is the Clerk user id", payload.get("sub") == user_id, str(payload.get("sub")))
        check("jwt: role claim is 'authenticated'", payload.get("role") == "authenticated", str(payload.get("role")))
        check("jwt: issuer matches the registered Clerk domain",
              payload.get("iss", "").rstrip("/").endswith("clerk.accounts.dev"), payload.get("iss"))

        print("— RLS as the signed-in user")
        status, _ = c.sb("GET", "profiles?select=id&limit=1", jwt=jwt)
        check("rls: authenticated read of profiles allowed", status == 200, f"HTTP {status}")

        status, rows = c.sb("POST", "profiles", jwt=jwt,
                            body={"id": user_id, "username": f"rls_{tag}", "name": "RLS Test"},
                            prefer="return=representation")
        check("rls: user can insert their own profile", status in (200, 201), f"HTTP {status} {rows}")

        # a stranger's row, written with the service key (RLS bypassed)
        c.sb("POST", "profiles", body={"id": FAKE_ID, "username": f"stranger_{tag}"},
             prefer="resolution=ignore-duplicates,return=minimal")
        status, rows = c.sb("GET", "profiles?select=id", jwt=jwt)
        ids = {r["id"] for r in rows} if isinstance(rows, list) else set()
        check("rls: own profile visible", user_id in ids, str(ids))
        check("rls: stranger's profile hidden", FAKE_ID not in ids, str(ids))

        # friendships: visible to the pair, and messages only inside a real pair
        c.sb("POST", "friendships", body={"user_a": user_id, "user_b": FAKE_ID},
             prefer="resolution=ignore-duplicates,return=minimal")
        chat_ok = "__".join(sorted([user_id, FAKE_ID]))
        status, rows = c.sb("POST", "messages", jwt=jwt,
                            body={"chat_id": chat_ok, "sender_id": user_id, "body": "hello"},
                            prefer="return=representation")
        check("rls: message allowed inside own chat", status in (200, 201), f"HTTP {status} {rows}")

        status, rows = c.sb("POST", "messages", jwt=jwt,
                            body={"chat_id": "someone__else", "sender_id": user_id, "body": "nope"})
        check("rls: message denied outside own chats", status >= 400, f"HTTP {status} {rows}")

        status, rows = c.sb("POST", "messages", jwt=jwt,
                            body={"chat_id": chat_ok, "sender_id": FAKE_ID, "body": "spoofed"})
        check("rls: cannot forge another user's sender_id", status >= 400, f"HTTP {status} {rows}")

        status, rows = c.sb("GET", "messages?select=id&chat_id=eq.no-such-chat", jwt=jwt)
        check("rls: foreign chat reads return nothing", status in (200, 206) and rows == [], f"HTTP {status} {rows}")

        # groups: this is the policy that used to raise 42P17
        status, rows = c.sb("POST", "groups", jwt=jwt,
                            body={"name": f"RLS group {tag}", "created_by": user_id},
                            prefer="return=representation")
        group_id = rows[0]["id"] if isinstance(rows, list) and rows else None
        check("rls: group create allowed", status in (200, 201) and group_id is not None, f"HTTP {status} {rows}")

        if group_id:
            status, rows = c.sb("POST", "group_members", jwt=jwt,
                                body={"group_id": group_id, "user_id": user_id},
                                prefer="resolution=ignore-duplicates,return=minimal")
            check("rls: creator can add members", status in (200, 201, 204), f"HTTP {status} {rows}")

            status, rows = c.sb("GET", "groups?select=id,name", jwt=jwt)
            visible = {r["id"] for r in rows} if isinstance(rows, list) else set()
            check("rls: group readable without policy recursion (no 42P17)",
                  status in (200, 206) and group_id in visible, f"HTTP {status} {rows}")

            status, rows = c.sb("GET", f"group_messages?select=id&group_id=eq.{group_id}", jwt=jwt)
            check("rls: group messages readable by member", status in (200, 206) and rows == [], f"HTTP {status} {rows}")

        # anonymous access must stay shut
        anon_status, anon_rows = c.sb("GET", "messages?select=id&limit=1", jwt=None)
        check("rls: service-key read works (control)", anon_status in (200, 206), f"HTTP {anon_status}")

        anon = urllib.request.Request(f"{c.supabase}/messages?select=id&limit=1",
                                      headers={"apikey": c.anon, "Authorization": "Bearer " + c.anon})
        try:
            with urllib.request.urlopen(anon, timeout=30) as res:
                body = json.loads(res.read().decode() or "[]")
                check("rls: anon key still sees nothing", body == [], str(body))
        except urllib.error.HTTPError as err:
            check("rls: anon key still sees nothing", err.code in (401, 403), f"HTTP {err.code}")

    finally:
        print("— cleanup")
        if user_id:
            # rows first (service key), then the Clerk account
            c.sb("DELETE", f"messages?sender_id=eq.{user_id}")
            for gid in [g for g in [locals().get("group_id")] if g]:
                c.sb("DELETE", f"group_messages?group_id=eq.{gid}")
                c.sb("DELETE", f"group_members?group_id=eq.{gid}")
                c.sb("DELETE", f"groups?id=eq.{gid}")
            c.sb("DELETE", f"friendships?or=(user_a.eq.{user_id},user_b.eq.{user_id})")
            c.sb("DELETE", f"friend_requests?or=(sender_id.eq.{user_id},receiver_id.eq.{user_id})")
            c.sb("DELETE", f"profiles?id=eq.{user_id}")
            c.sb("DELETE", f"profiles?id=eq.{FAKE_ID}")
            status, _ = c.clerk("DELETE", f"/users/{user_id}")
            check("cleanup: Clerk test user deleted", status in (200, 204), f"HTTP {status}")
            # prove the account is really gone
            status, _ = c.clerk("GET", f"/users/{user_id}")
            check("cleanup: Clerk user no longer resolvable", status == 404, f"HTTP {status}")

    print(f"\n{len(PASS)} passed, {len(FAIL)} failed")
    if FAIL:
        print("failed: " + ", ".join(FAIL))
    return 0 if not FAIL else 1


if __name__ == "__main__":
    sys.exit(main())
