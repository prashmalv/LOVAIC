"""
Console sign-in for the LOVAIC demo portals.

Accounts are stored as salted PBKDF2 hashes (never plain text):
  • built-in partner account (shared with channel partners for client demos)
  • extra accounts from env LOVAIC_ACCOUNTS — a JSON list of
      {"email": "...", "hash": "pbkdf2_sha256$...", "name": "...", "role": "admin"}
    generate a hash with:  python tools/hash_password.py

A successful sign-in returns an HMAC-signed token (12 h). Set LOVAIC_AUTH_SECRET
so tokens survive restarts / multiple replicas; otherwise a random per-process
secret is used. Failed attempts are rate-limited per client IP.

Scope: this gates the web console. The detection API itself stays open for the
demo (camera streams are embedded as <img> URLs).
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import secrets
import time

TOKEN_TTL = 12 * 3600
_SECRET = (os.getenv("LOVAIC_AUTH_SECRET") or secrets.token_hex(32)).encode()

_BUILTIN = [
    {"email": "partners@rightleft.ai", "name": "RightLeft AI Partner", "role": "partner",
     "hash": "pbkdf2_sha256$200000$qFciVVu6xD+Pii7ZF2Ejbw==$YmbXB6o7Dyy95FPj/fBSTYFdfAs3oocqeU7jC4Kcmm0="},
]


def _accounts() -> dict[str, dict]:
    accts = {a["email"].lower(): a for a in _BUILTIN}
    raw = os.getenv("LOVAIC_ACCOUNTS", "").strip()
    if raw:
        try:
            for a in json.loads(raw):
                if a.get("email") and a.get("hash"):
                    accts[a["email"].strip().lower()] = a
        except json.JSONDecodeError:
            print("[auth] LOVAIC_ACCOUNTS is not valid JSON — ignored", flush=True)
    return accts


def hash_password(password: str, iterations: int = 200_000) -> str:
    salt = os.urandom(16)
    h = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, iterations)
    return f"pbkdf2_sha256${iterations}${base64.b64encode(salt).decode()}${base64.b64encode(h).decode()}"


def _check(password: str, stored: str) -> bool:
    try:
        algo, it, salt, digest = stored.split("$")
        if algo != "pbkdf2_sha256":
            return False
        h = hashlib.pbkdf2_hmac("sha256", password.encode(), base64.b64decode(salt), int(it))
        return hmac.compare_digest(h, base64.b64decode(digest))
    except Exception:  # noqa: BLE001
        return False


# --- rate limit: 8 failures per IP per 10 minutes ---------------------------
_FAILS: dict[str, list[float]] = {}
WINDOW, MAX_FAILS = 600, 8


def _blocked(ip: str) -> bool:
    now = time.time()
    _FAILS[ip] = [t for t in _FAILS.get(ip, []) if now - t < WINDOW]
    return len(_FAILS[ip]) >= MAX_FAILS


def _sign(payload: dict) -> str:
    body = base64.urlsafe_b64encode(json.dumps(payload, separators=(",", ":")).encode()).decode().rstrip("=")
    sig = hmac.new(_SECRET, body.encode(), hashlib.sha256).hexdigest()
    return f"{body}.{sig}"


def verify(token: str) -> dict | None:
    try:
        body, sig = token.rsplit(".", 1)
        if not hmac.compare_digest(sig, hmac.new(_SECRET, body.encode(), hashlib.sha256).hexdigest()):
            return None
        payload = json.loads(base64.urlsafe_b64decode(body + "=" * (-len(body) % 4)))
        if payload.get("exp", 0) < time.time():
            return None
        if payload.get("email") not in _accounts():
            return None   # account removed since the token was issued
        return payload
    except Exception:  # noqa: BLE001
        return None


def login(email: str, password: str, ip: str) -> dict:
    if _blocked(ip):
        return {"ok": False, "error": "Too many attempts — please wait a few minutes."}
    acct = _accounts().get((email or "").strip().lower())
    if not acct or not _check(password or "", acct["hash"]):
        _FAILS.setdefault(ip, []).append(time.time())
        return {"ok": False, "error": "Incorrect email or password."}
    exp = int(time.time()) + TOKEN_TTL
    payload = {"email": acct["email"].lower(), "name": acct.get("name", ""), "role": acct.get("role", "user"), "exp": exp}
    return {"ok": True, "token": _sign(payload), **payload}
