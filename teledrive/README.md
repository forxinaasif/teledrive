# TeleDrive

A Google Drive-inspired cloud photo storage web application powered by **Telegram's MTProto API (Telethon)** as the unlimited storage backend, **FastAPI** for async streaming, **PostgreSQL** for metadata & folder hierarchy, and **Vanilla HTML5 / CSS3 / JavaScript**.

## Modes

1. **Instant Frontend MVP Preview (Zero Setup)**:
   - Open `frontend/index.html` with VS Code **Live Server** (or directly in your browser).
   - Automatically enters **Interactive MVP Preview Mode** with sample photos, folders, local file upload, lightbox preview, rename, search, Grid/List toggle, Trash, and Storage Info.
2. **Full-Stack Production Mode (FastAPI + PostgreSQL + Telegram MTProto)**:
   - Serves the UI at `http://localhost:8000`, stores metadata in PostgreSQL, caches WebP thumbnails locally, and uploads/streams original photos via Telethon.

---

## Project Structure

```text
teledrive/
├── .vscode/
│   ├── launch.json          # Press F5 in VS Code to start FastAPI
│   └── settings.json        # Python interpreter & extraPaths for Pylance
├── .env.example
├── .gitignore
├── README.md
├── backend/
│   ├── main.py              # FastAPI app, REST endpoints, streaming, thumbnail cache
│   ├── database.py          # Async SQLAlchemy engine & PostgreSQL session setup
│   ├── models.py            # SQLAlchemy ORM models & Pydantic schemas
│   ├── telegram_service.py  # Telethon MTProto client & first-time auth CLI
│   └── requirements.txt     # Python dependencies
└── frontend/
    ├── index.html           # Dashboard UI & modals
    ├── style.css            # Google Drive-inspired responsive CSS
    └── app.js               # Vanilla JS Fetch API client + MVP preview fallback
```

---

## Step-by-Step Full-Stack Setup

### 1. Open in VS Code

Open the `teledrive` folder (`File -> Open Folder...`).

### 2. Create a Python Virtual Environment & Install Dependencies

**Windows (PowerShell):**
```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt
```

**macOS / Linux:**
```bash
python3 -m venv .venv
.venv/bin/pip install -r backend/requirements.txt
```

### 3. Configure PostgreSQL

Create a database named `teledrive`:

```sql
CREATE DATABASE teledrive;
```

### 4. Configure `.env`

```powershell
Copy-Item .env.example .env
```

Update `.env` with your credentials from [https://my.telegram.org/apps](https://my.telegram.org/apps) and your PostgreSQL password:

```env
TELEGRAM_API_ID=12345678
TELEGRAM_API_HASH=your_32_character_api_hash
TELEGRAM_PHONE=+12345678900
TELEGRAM_CHANNEL_ID=me
DATABASE_URL=postgresql+asyncpg://postgres:your_password@localhost:5432/teledrive
```

### 5. Authenticate the Telethon Session (First-Time Setup)

```powershell
.\.venv\Scripts\python.exe backend\telegram_service.py
```

Enter the login code sent to your Telegram app to persist `backend/teledrive_session.session`.

### 6. Run the Server

```powershell
cd backend
..\.venv\Scripts\python.exe -m uvicorn main:app --host 127.0.0.1 --port 8000 --reload
```

Open **[http://localhost:8000](http://localhost:8000)** in your browser.
