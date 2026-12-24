"""
Dowtube Backend Server — FastAPI + SQLite Auth + Signed Tokens + yt-dlp

Zero extra packages required beyond backend/requirements.txt:
  pip install -r backend/requirements.txt
  python backend/server.py

Optional environment variables:
  DOWTUBE_SECRET   Secret key for signing auth tokens (auto-generated in backend/.secret_key if unset)
  DOWTUBE_DB       Path to SQLite database file (defaults to backend/dowtube.db)
  DOWTUBE_HOST     Bind host (defaults to 127.0.0.1)
  DOWTUBE_PORT     Bind port (defaults to 8000)

Note: Ensure ffmpeg is installed on your PATH for MP3 extraction or 1080p MP4 merging.
"""

import base64
import hashlib
import hmac
import json
import os
import re
import secrets
import shutil
import sqlite3
import tempfile
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import List, Literal, Optional

from fastapi import BackgroundTasks, Depends, FastAPI, Header, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
import yt_dlp

BASE_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = BASE_DIR.parent
DB_PATH = Path(os.environ.get("DOWTUBE_DB", str(BASE_DIR / "dowtube.db")))
SECRET_FILE = BASE_DIR / ".secret_key"
PBKDF2_ITERATIONS = 200_000
EMAIL_RE = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]{2,}$")


def _load_or_create_secret() -> bytes:
    env_secret = os.environ.get("DOWTUBE_SECRET", "").strip()
    if env_secret:
        return env_secret.encode("utf-8")
    if SECRET_FILE.exists():
        data = SECRET_FILE.read_text(encoding="utf-8").strip()
        if data:
            return data.encode("utf-8")
    generated = secrets.token_hex(32)
    SECRET_FILE.write_text(generated, encoding="utf-8")
    return generated.encode("utf-8")


SECRET_KEY = _load_or_create_secret()


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _b64url_encode(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def _b64url_decode(encoded: str) -> bytes:
    padding = "=" * (-len(encoded) % 4)
    return base64.urlsafe_b64decode(encoded + padding)


def _hash_password(password: str, salt: str) -> str:
    dk = hashlib.pbkdf2_hmac(
        "sha256",
        password.encode("utf-8"),
        salt.encode("utf-8"),
        PBKDF2_ITERATIONS,
    )
    return dk.hex()


def _create_token(user_id: str, role: str, remember: bool = True) -> str:
    ttl = 7 * 24 * 3600 if remember else 12 * 3600
    header = {"alg": "HS256", "typ": "JWT"}
    payload = {
        "sub": user_id,
        "role": role,
        "iat": int(time.time()),
        "exp": int(time.time()) + ttl,
    }
    h_b64 = _b64url_encode(json.dumps(header, separators=(",", ":")).encode("utf-8"))
    p_b64 = _b64url_encode(json.dumps(payload, separators=(",", ":")).encode("utf-8"))
    signing_input = f"{h_b64}.{p_b64}".encode("ascii")
    sig = hmac.new(SECRET_KEY, signing_input, hashlib.sha256).digest()
    return f"{h_b64}.{p_b64}.{_b64url_encode(sig)}"


def _verify_token(token: str) -> dict:
    parts = token.split(".")
    if len(parts) != 3:
        raise HTTPException(status_code=401, detail="Invalid authentication token.")
    h_b64, p_b64, sig_b64 = parts
    signing_input = f"{h_b64}.{p_b64}".encode("ascii")
    expected_sig = _b64url_encode(
        hmac.new(SECRET_KEY, signing_input, hashlib.sha256).digest()
    )
    if not hmac.compare_digest(sig_b64, expected_sig):
        raise HTTPException(status_code=401, detail="Invalid token signature.")
    try:
        payload = json.loads(_b64url_decode(p_b64).decode("utf-8"))
    except Exception:
        raise HTTPException(status_code=401, detail="Malformed token payload.")
    if int(payload.get("exp", 0)) < int(time.time()):
        raise HTTPException(status_code=401, detail="Session expired. Please sign in again.")
    return payload


def _get_conn() -> sqlite3.Connection:
    conn = sqlite3.connect(str(DB_PATH))
    conn.row_factory = sqlite3.Row
    return conn


def _init_db() -> None:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    with _get_conn() as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS users (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                email TEXT NOT NULL UNIQUE,
                role TEXT NOT NULL DEFAULT 'user',
                status TEXT NOT NULL DEFAULT 'active',
                salt TEXT NOT NULL,
                password_hash TEXT NOT NULL,
                created_at TEXT NOT NULL,
                last_login_at TEXT NOT NULL
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS history (
                id TEXT PRIMARY KEY,
                user_id TEXT,
                owner_email TEXT NOT NULL,
                owner_name TEXT NOT NULL,
                title TEXT NOT NULL,
                category TEXT NOT NULL,
                source TEXT NOT NULL,
                format TEXT NOT NULL,
                size_text TEXT NOT NULL,
                url TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL,
                timestamp_text TEXT NOT NULL,
                FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE SET NULL
            )
            """
        )
        conn.commit()


def _sanitize_user(row: sqlite3.Row) -> dict:
    return {
        "id": row["id"],
        "name": row["name"],
        "email": row["email"],
        "role": row["role"],
        "status": row["status"],
        "createdAt": row["created_at"],
        "lastLoginAt": row["last_login_at"],
    }


def _sanitize_history(row: sqlite3.Row) -> dict:
    return {
        "id": row["id"],
        "ownerEmail": row["owner_email"],
        "ownerName": row["owner_name"],
        "title": row["title"],
        "category": row["category"],
        "source": row["source"],
        "format": row["format"],
        "sizeText": row["size_text"],
        "url": row["url"],
        "createdAt": row["created_at"],
        "timestampText": row["timestamp_text"],
    }


def _get_optional_user(authorization: Optional[str]) -> Optional[dict]:
    if not authorization or not authorization.lower().startswith("bearer "):
        return None
    token = authorization.split(" ", 1)[1].strip()
    if not token:
        return None
    payload = _verify_token(token)
    with _get_conn() as conn:
        row = conn.execute("SELECT * FROM users WHERE id = ?", (payload.get("sub"),)).fetchone()
    if not row:
        raise HTTPException(status_code=401, detail="Account no longer exists.")
    if row["status"] == "suspended":
        raise HTTPException(status_code=403, detail="This account has been suspended by an administrator.")
    return _sanitize_user(row)


def _require_user(authorization: Optional[str] = Header(default=None)) -> dict:
    user = _get_optional_user(authorization)
    if not user:
        raise HTTPException(status_code=401, detail="Authentication required.")
    return user


def _require_admin(user: dict = Depends(_require_user)) -> dict:
    if user["role"] != "admin":
        raise HTTPException(status_code=403, detail="Administrator privileges required.")
    return user


_init_db()

app = FastAPI(title="Dowtube Server", version="2.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
)


# ------------------------------------------------------------
# Request Models
# ------------------------------------------------------------
class RegisterRequest(BaseModel):
    name: str = Field(min_length=2, max_length=100)
    email: str
    password: str = Field(min_length=6, max_length=128)
    role: Literal["user", "admin"] = "user"
    remember: bool = True
    autoLogin: bool = True


class LoginRequest(BaseModel):
    email: str
    password: str
    expectedRole: Optional[Literal["user", "admin"]] = None
    remember: bool = True


class ProfileUpdateRequest(BaseModel):
    name: str = Field(min_length=2, max_length=100)


class ChangePasswordRequest(BaseModel):
    currentPassword: str
    newPassword: str = Field(min_length=6, max_length=128)


class AdminUserUpdateRequest(BaseModel):
    role: Optional[Literal["user", "admin"]] = None
    status: Optional[Literal["active", "suspended"]] = None


class HistoryCreateRequest(BaseModel):
    title: str
    category: str = "video"
    source: str = "Dowtube"
    format: str = "—"
    sizeText: str = "—"
    url: str = ""
    timestampText: str = ""


class BulkDeleteRequest(BaseModel):
    ids: List[str]


# ------------------------------------------------------------
# Health & Auth Status
# ------------------------------------------------------------
@app.get("/api/health")
def health():
    with _get_conn() as conn:
        admin_count = conn.execute(
            "SELECT COUNT(*) FROM users WHERE role = 'admin'"
        ).fetchone()[0]
    return {
        "status": "ok",
        "service": "dowtube-server",
        "version": "2.0.0",
        "auth": "sqlite-jwt",
        "hasAdmin": admin_count > 0,
    }


@app.get("/api/auth/status")
def auth_status():
    with _get_conn() as conn:
        total = conn.execute("SELECT COUNT(*) FROM users").fetchone()[0]
        admins = conn.execute("SELECT COUNT(*) FROM users WHERE role = 'admin'").fetchone()[0]
    return {"hasAdmin": admins > 0, "userCount": total}


# ------------------------------------------------------------
# Auth Endpoints
# ------------------------------------------------------------
@app.post("/api/auth/register")
def register(req: RegisterRequest, authorization: Optional[str] = Header(default=None)):
    clean_name = req.name.strip()
    clean_email = req.email.strip().lower()
    if not EMAIL_RE.match(clean_email):
        raise HTTPException(status_code=400, detail="Please enter a valid email address.")

    with _get_conn() as conn:
        existing = conn.execute("SELECT id FROM users WHERE email = ?", (clean_email,)).fetchone()
        if existing:
            raise HTTPException(status_code=409, detail="An account with this email already exists.")

        admin_count = conn.execute(
            "SELECT COUNT(*) FROM users WHERE role = 'admin'"
        ).fetchone()[0]

        final_role = "user"
        if req.role == "admin":
            if admin_count == 0:
                final_role = "admin"
            else:
                caller = _get_optional_user(authorization)
                if not caller or caller["role"] != "admin":
                    raise HTTPException(
                        status_code=403,
                        detail="Only an existing admin can create another admin account.",
                    )
                final_role = "admin"

        salt = secrets.token_hex(16)
        pw_hash = _hash_password(req.password, salt)
        user_id = f"usr_{secrets.token_hex(8)}"
        now_iso = _utc_now_iso()

        conn.execute(
            """
            INSERT INTO users (id, name, email, role, status, salt, password_hash, created_at, last_login_at)
            VALUES (?, ?, ?, ?, 'active', ?, ?, ?, ?)
            """,
            (user_id, clean_name, clean_email, final_role, salt, pw_hash, now_iso, now_iso),
        )
        conn.commit()
        row = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()

    user = _sanitize_user(row)
    token = _create_token(user["id"], user["role"], remember=req.remember) if req.autoLogin else None
    return {"user": user, "token": token}


@app.post("/api/auth/login")
def login(req: LoginRequest):
    clean_email = req.email.strip().lower()
    if not EMAIL_RE.match(clean_email):
        raise HTTPException(status_code=400, detail="Please enter a valid email address.")

    with _get_conn() as conn:
        row = conn.execute("SELECT * FROM users WHERE email = ?", (clean_email,)).fetchone()
        if not row:
            raise HTTPException(status_code=401, detail="Invalid email or password.")

        attempt = _hash_password(req.password, row["salt"])
        if not hmac.compare_digest(attempt, row["password_hash"]):
            raise HTTPException(status_code=401, detail="Invalid email or password.")

        if req.expectedRole == "admin" and row["role"] != "admin":
            raise HTTPException(
                status_code=403,
                detail="This account does not have Administrator privileges. Please use User Login.",
            )

        if row["status"] == "suspended":
            raise HTTPException(
                status_code=403,
                detail="This account has been suspended by an administrator.",
            )

        now_iso = _utc_now_iso()
        conn.execute("UPDATE users SET last_login_at = ? WHERE id = ?", (now_iso, row["id"]))
        conn.commit()
        updated = conn.execute("SELECT * FROM users WHERE id = ?", (row["id"],)).fetchone()

    user = _sanitize_user(updated)
    token = _create_token(user["id"], user["role"], remember=req.remember)
    return {"user": user, "token": token}


@app.get("/api/auth/me")
def get_me(user: dict = Depends(_require_user)):
    return {"user": user}


@app.patch("/api/auth/me")
def update_me(req: ProfileUpdateRequest, user: dict = Depends(_require_user)):
    clean_name = req.name.strip()
    if len(clean_name) < 2:
        raise HTTPException(status_code=400, detail="Display name must be at least 2 characters.")
    with _get_conn() as conn:
        conn.execute("UPDATE users SET name = ? WHERE id = ?", (clean_name, user["id"]))
        conn.commit()
        row = conn.execute("SELECT * FROM users WHERE id = ?", (user["id"],)).fetchone()
    return {"user": _sanitize_user(row)}


@app.post("/api/auth/change-password")
def change_password(req: ChangePasswordRequest, user: dict = Depends(_require_user)):
    with _get_conn() as conn:
        row = conn.execute("SELECT * FROM users WHERE id = ?", (user["id"],)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Account not found.")
        attempt = _hash_password(req.currentPassword, row["salt"])
        if not hmac.compare_digest(attempt, row["password_hash"]):
            raise HTTPException(status_code=400, detail="Current password is incorrect.")
        new_salt = secrets.token_hex(16)
        new_hash = _hash_password(req.newPassword, new_salt)
        conn.execute(
            "UPDATE users SET salt = ?, password_hash = ? WHERE id = ?",
            (new_salt, new_hash, user["id"]),
        )
        conn.commit()
    return {"ok": True}


# ------------------------------------------------------------
# Admin Endpoints
# ------------------------------------------------------------
@app.get("/api/admin/users")
def admin_list_users(_: dict = Depends(_require_admin)):
    with _get_conn() as conn:
        rows = conn.execute("SELECT * FROM users ORDER BY created_at DESC").fetchall()
    users = [_sanitize_user(r) for r in rows]
    stats = {
        "total": len(users),
        "active": sum(1 for u in users if u["status"] == "active"),
        "suspended": sum(1 for u in users if u["status"] == "suspended"),
        "admins": sum(1 for u in users if u["role"] == "admin"),
    }
    return {"users": users, "stats": stats}


@app.patch("/api/admin/users/{user_id}")
def admin_update_user(
    user_id: str,
    req: AdminUserUpdateRequest,
    admin: dict = Depends(_require_admin),
):
    if user_id == admin["id"]:
        raise HTTPException(status_code=400, detail="You cannot modify your own active admin role or status.")
    with _get_conn() as conn:
        row = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="User not found.")
        new_role = req.role or row["role"]
        new_status = req.status or row["status"]
        conn.execute(
            "UPDATE users SET role = ?, status = ? WHERE id = ?",
            (new_role, new_status, user_id),
        )
        conn.commit()
        updated = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
    return {"user": _sanitize_user(updated)}


@app.delete("/api/admin/users/{user_id}")
def admin_delete_user(user_id: str, admin: dict = Depends(_require_admin)):
    if user_id == admin["id"]:
        raise HTTPException(status_code=400, detail="You cannot delete your own active admin account.")
    with _get_conn() as conn:
        cur = conn.execute("DELETE FROM users WHERE id = ?", (user_id,))
        conn.commit()
    if cur.rowcount == 0:
        raise HTTPException(status_code=404, detail="User not found.")
    return {"ok": True}


# ------------------------------------------------------------
# Persisted History Endpoints (Per-User / Admin Global)
# ------------------------------------------------------------
@app.get("/api/history")
def list_history(user: dict = Depends(_require_user)):
    with _get_conn() as conn:
        if user["role"] == "admin":
            rows = conn.execute(
                "SELECT * FROM history ORDER BY created_at DESC LIMIT 300"
            ).fetchall()
        else:
            rows = conn.execute(
                "SELECT * FROM history WHERE owner_email = ? ORDER BY created_at DESC LIMIT 200",
                (user["email"],),
            ).fetchall()
    return {"items": [_sanitize_history(r) for r in rows]}


@app.post("/api/history")
def add_history(req: HistoryCreateRequest, user: dict = Depends(_require_user)):
    item_id = f"his_{secrets.token_hex(8)}"
    now_iso = _utc_now_iso()
    ts_text = req.timestampText or now_iso
    with _get_conn() as conn:
        conn.execute(
            """
            INSERT INTO history
              (id, user_id, owner_email, owner_name, title, category, source, format, size_text, url, created_at, timestamp_text)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                item_id,
                user["id"],
                user["email"],
                user["name"],
                req.title[:240],
                req.category,
                req.source,
                req.format,
                req.sizeText,
                req.url,
                now_iso,
                ts_text,
            ),
        )
        conn.commit()
        row = conn.execute("SELECT * FROM history WHERE id = ?", (item_id,)).fetchone()
    return {"item": _sanitize_history(row)}


@app.delete("/api/history/{item_id}")
def delete_history_item(item_id: str, user: dict = Depends(_require_user)):
    with _get_conn() as conn:
        if user["role"] == "admin":
            cur = conn.execute("DELETE FROM history WHERE id = ?", (item_id,))
        else:
            cur = conn.execute(
                "DELETE FROM history WHERE id = ? AND owner_email = ?",
                (item_id, user["email"]),
            )
        conn.commit()
    if cur.rowcount == 0:
        raise HTTPException(status_code=404, detail="History item not found.")
    return {"ok": True}


@app.post("/api/history/bulk-delete")
def bulk_delete_history(req: BulkDeleteRequest, user: dict = Depends(_require_user)):
    if not req.ids:
        return {"deleted": 0}
    placeholders = ",".join("?" for _ in req.ids)
    with _get_conn() as conn:
        if user["role"] == "admin":
            cur = conn.execute(
                f"DELETE FROM history WHERE id IN ({placeholders})",
                tuple(req.ids),
            )
        else:
            cur = conn.execute(
                f"DELETE FROM history WHERE id IN ({placeholders}) AND owner_email = ?",
                (*req.ids, user["email"]),
            )
        conn.commit()
    return {"deleted": cur.rowcount}


# ------------------------------------------------------------
# Media Extraction Endpoints (yt-dlp)
# ------------------------------------------------------------
def _cleanup_dir(path: str) -> None:
    shutil.rmtree(path, ignore_errors=True)


@app.get("/api/info")
def media_info(url: str = Query(..., min_length=8)):
    opts = {
        "quiet": True,
        "no_warnings": True,
        "skip_download": True,
        "noplaylist": True,
    }
    try:
        with yt_dlp.YoutubeDL(opts) as ydl:
            info = ydl.extract_info(url, download=False)
        return {
            "title": info.get("title") or "Untitled Media",
            "duration": info.get("duration") or 0,
            "uploader": info.get("uploader") or "",
            "extractor": info.get("extractor_key") or "",
        }
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.get("/api/download")
def download_media(
    background_tasks: BackgroundTasks,
    url: str = Query(..., min_length=8),
    kind: Literal["video", "audio"] = "video",
    quality: str = "720p",
):
    tmp_dir = tempfile.mkdtemp(prefix="dowtube_")
    out_tpl = os.path.join(tmp_dir, "%(title).80s.%(ext)s")

    if kind == "audio":
        if quality == "wav":
            post_fmt = "wav"
            pref_q = "0"
        elif quality in {"320kbps", "192kbps"}:
            post_fmt = "mp3"
            pref_q = quality.replace("kbps", "")
        else:
            post_fmt = "m4a"
            pref_q = "128"

        opts = {
            "format": "bestaudio/best",
            "outtmpl": out_tpl,
            "noplaylist": True,
            "quiet": True,
            "postprocessors": [
                {
                    "key": "FFmpegExtractAudio",
                    "preferredcodec": post_fmt,
                    "preferredquality": pref_q,
                }
            ],
        }
    else:
        height_map = {"1080p": 1080, "720p": 720, "480p": 480, "360p": 360}
        max_h = height_map.get(quality, 720)
        opts = {
            "format": f"bestvideo[height<={max_h}][ext=mp4]+bestaudio[ext=m4a]/best[height<={max_h}][ext=mp4]/best",
            "outtmpl": out_tpl,
            "merge_output_format": "mp4",
            "noplaylist": True,
            "quiet": True,
        }

    try:
        with yt_dlp.YoutubeDL(opts) as ydl:
            ydl.download([url])

        files = [p for p in Path(tmp_dir).iterdir() if p.is_file()]
        if not files:
            raise RuntimeError("No output file produced.")

        target = files[0]
        background_tasks.add_task(_cleanup_dir, tmp_dir)
        return FileResponse(
            path=str(target),
            filename=target.name,
            media_type="application/octet-stream",
        )
    except Exception as exc:
        _cleanup_dir(tmp_dir)
        raise HTTPException(status_code=400, detail=str(exc))


# ------------------------------------------------------------
# Static Frontend Routes (Single-URL Connected App)
# ------------------------------------------------------------
JS_DIR = PROJECT_ROOT / "js"
if JS_DIR.is_dir():
    app.mount("/js", StaticFiles(directory=str(JS_DIR)), name="js")


@app.get("/", include_in_schema=False)
def serve_index():
    return FileResponse(str(PROJECT_ROOT / "index.html"))


@app.get("/index.html", include_in_schema=False)
def serve_index_html():
    return FileResponse(str(PROJECT_ROOT / "index.html"))


@app.get("/styles.css", include_in_schema=False)
def serve_styles():
    return FileResponse(str(PROJECT_ROOT / "styles.css"), media_type="text/css")


@app.get("/manifest.json", include_in_schema=False)
def serve_manifest():
    return FileResponse(str(PROJECT_ROOT / "manifest.json"), media_type="application/manifest+json")


@app.get("/sw.js", include_in_schema=False)
def serve_sw():
    return FileResponse(str(PROJECT_ROOT / "sw.js"), media_type="application/javascript")


if __name__ == "__main__":
    import uvicorn

    host = os.environ.get("DOWTUBE_HOST", "127.0.0.1")
    port = int(os.environ.get("DOWTUBE_PORT", "8000"))
    print(f"Dowtube server running at http://{host}:{port}")
    uvicorn.run(app, host=host, port=port)
