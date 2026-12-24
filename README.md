# Dowtube — Media Downloader & Converter

A clean, professional, zero-build web app inspired by Snaptube, designed for both **Desktop** and **Android phones**.

## Features Included

- **Dowtube Media Downloader**
  - Auto-detects URLs for **YouTube**, **Instagram Reels**, **WhatsApp Status**, **Twitter / X**, **Facebook**, **TikTok**, **Vimeo**, and direct media links (`.mp4`, `.mp3`, `.wav`, `.ogg`, `.m4a`).
  - Video (MP4: 1080p, 720p, 480p, 360p) and Audio (MP3 320/192kbps, M4A 128kbps, WAV) quality picker.
- **Image → PDF Converter** *(100% local in browser)*
  - Upload multiple JPG/PNG/WebP/GIF images, reorder pages, choose A4/Letter/Fit, orientation, margin, and image quality (Balanced / High / Compact), and download a real PDF file.
- **Audio Converter & Video-to-Audio** *(100% local in browser)*
  - Upload audio or video files, preview playback, adjust sample rate, Stereo/Mono, trim start/end, and volume boost, and download lossless 16-bit PCM `.wav`.
- **PDF → Word Converter** *(100% local in browser)*
  - Extract text from PDFs, review/edit inline, and export as a valid `.docx`, `.doc`, or `.txt` file.
- **Download History with Badge, Export & Delete**
  - Persistent `localStorage` history with live badge count on both desktop header and Android bottom nav bar, plus a **Recent History** preview on the home screen.
  - Filter by category, search (with Clear Filters state), check/select individual items or all items, open saved links, export history to **CSV**, delete selected items, or clear all history.
- **Live Date, Time & Year Display**
  - Always visible in the header (desktop) and top strip (tablet/Android/mobile), and stamped onto every history item and chat message.
- **Dowtube Chat Box**
  - Dedicated floating assistant strictly focused on Dowtube tools, supported platforms, pasted-link detection (loads directly into Downloader), live history count, and date/time/year.
- **User Login, Sign Up & Admin Login (Dual-Mode)**
  - Clean modal with **User Login**, **Sign Up** (with password strength indicator & confirmation), and **Admin Login** (guides first-time Admin account creation — no hardcoded backdoor passwords).
  - **Browser Mode**: Passwords hashed with salted SHA-256 and stored locally in `localStorage`.
  - **Server Mode** (when `backend/server.py` is connected): Real **SQLite database** (`backend/dowtube.db`), **PBKDF2-HMAC-SHA256** (200,000 iterations + random salt), **HS256 signed expiring tokens**, and server-persisted per-user Download History (`/api/history`).
  - **Account Profile Menu**: Edit display name, change password, view joined date/time/year, last login, and Sign Out.
  - **Admin Dashboard** (visible only when signed in as Admin): KPI summary, Registered Accounts table (search, promote/demote role, suspend/activate, delete, create new User/Admin without losing admin session), and All Activity Log with CSV export.
- **Responsive Android & Desktop UI**
  - Subtle, restrained transitions (no heavy animations), Light/Dark mode toggle, PWA manifest + offline service worker (`sw.js` when served over HTTP/HTTPS) for Android "Add to Home Screen".

## Quick Start

### Option A — Full Connected App (Recommended: Website + SQLite Auth + Live Downloads)
- **Windows:** Double-click [start_dowtube.bat](start_dowtube.bat) — it installs dependencies if needed, starts the server, and opens `http://127.0.0.1:8000`.
- **Manual / Mac / Linux:**
  ```bash
  pip install -r backend/requirements.txt
  python backend/server.py
  ```
  Then open `http://127.0.0.1:8000` in your browser. The frontend is served directly from the backend and **auto-connects** to `/api/*` with zero extra setup.

### Option B — Standalone Browser Mode (No Server Required)
1. Open [index.html](index.html) directly in Chrome, Edge, Firefox, or Android Chrome.
2. **Image → PDF**, **Audio Converter**, **PDF → Word**, **History**, **Date/Time/Year**, **Dowtube Chat**, and local **User/Admin Login** work immediately with zero setup.
3. If `backend/server.py` is already running at `http://127.0.0.1:8000`, Dowtube auto-detects and connects to it automatically. You can change or disconnect the server URL anytime via **Settings**.

## Optional: Enable Live Downloads + SQLite Server Auth

Running the included FastAPI server (`backend/server.py`) unlocks **both**:
- Live extraction from YouTube, Instagram Reels, WhatsApp, Twitter/X, Facebook, and TikTok (`yt-dlp` + `ffmpeg`).
- Persistent **SQLite + PBKDF2-SHA256 + HS256 signed-token authentication** and synced per-user Download History across browsers/devices.

1. Install Python 3.10+ and `ffmpeg`.
2. Run (zero extra packages needed beyond `backend/requirements.txt`):
   ```bash
   pip install -r backend/requirements.txt
   python backend/server.py
   ```
   Optional env vars: `DOWTUBE_SECRET`, `DOWTUBE_DB`, `DOWTUBE_HOST`, `DOWTUBE_PORT`.
3. In Dowtube, click the **Settings** gear icon (or **Browser Mode** pill), enter `http://127.0.0.1:8000`, click **Test Connection**, then **Save**.

### Backend API Endpoints

- `GET /api/health` • `GET /api/auth/status`
- `POST /api/auth/register` • `POST /api/auth/login`
- `GET /api/auth/me` • `PATCH /api/auth/me` • `POST /api/auth/change-password`
- `GET /api/admin/users` • `PATCH /api/admin/users/{id}` • `DELETE /api/admin/users/{id}`
- `GET /api/history` • `POST /api/history` • `DELETE /api/history/{id}` • `POST /api/history/bulk-delete`
- `GET /api/info` • `GET /api/download`
