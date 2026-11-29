# Manual — your car, understood

A Next.js + FastAPI rebuild of [bosch_hackathon](https://github.com/Sriram-Subramanian-02/bosch_hackathon). Start with **All vehicles** to chat across all four handbooks or compare models; select a specific vehicle for focused answers. Ask questions about vehicle handbooks, attach an image to find similar manual illustrations, and open original PDF pages beside cited answers.

## Architecture

Browser → Next.js on Vercel → FastAPI container → Cohere, Qdrant Cloud and MongoDB Atlas.

- **Frontend:** Next.js App Router, React, TypeScript, responsive vehicle selector, chat history, image uploads and PDF reference panel.
- **Backend:** FastAPI, vehicle-filtered retrieval, Cohere answer generation and PyMuPDF page rendering. No Streamlit or Poppler dependency.
- **Existing data:** `owners_manual_chunks` and `owners_manual_images` in Qdrant; `bosch.images_v1` in MongoDB. No embedding rebuild is needed for the existing collections.
- **Embeddings:** existing 2048-dimensional `embed-v5.0-pro` document vectors, queried with `embed-v5.0-fast`. Answer model: `command-a-plus-05-2026`.
- **History:** separate `manual_conversations_v2`, `manual_messages_v2` and `manual_rate_limits_v2` MongoDB collections. Legacy shared chat history is not imported.

The Next.js server signs an anonymous browser identity in an HttpOnly cookie. Only that identity can access its conversations. Backend credentials and the shared API key never enter client bundles. This is browser-session isolation, not an account/login system: clearing cookies or rotating `SESSION_SECRET` loses access to old history. The cookie renews for 30 days; stored conversations remain until deleted. The newest 100 turns are displayed.

## Run locally

Requires Node.js 24, Python 3.12 and [uv](https://docs.astral.sh/uv/).

1. Copy `backend/.env.example` to `backend/.env`, and `frontend/.env.example` to `frontend/.env.local`.
2. Fill Cohere, Qdrant and MongoDB credentials in the backend file. Set the same random `API_PROXY_KEY` (at least 32 characters) in both files. Generate a separate `SESSION_SECRET` for the frontend, also at least 32 characters. `python3 -c 'import secrets; print(secrets.token_urlsafe(48))'` generates one secret.
3. Start the API:

```bash
cd backend
uv sync --frozen
uv run python -m app.bootstrap
uv run uvicorn app.main:app --host 127.0.0.1 --port 8001
```

The bootstrap verifies dimensions and creates `metadata.car_name` keyword indexes if missing. It does not replace vectors or collections. Allow this machine's IP in Atlas Network Access.

4. In another terminal:

```bash
cd frontend
npm ci
npm run dev
```

Open http://127.0.0.1:3000. API health: http://127.0.0.1:8001/health.

Alternatively, after setting the same environment files, run `docker compose up --build` from the repository root.

## Deploy

### 1. FastAPI on Render

Create a Blueprint from this repository using the included `render.yaml`, or create a Docker web service with Docker context `backend` and Dockerfile `backend/Dockerfile`.

Set these backend environment variables:

| Variable | Value |
| --- | --- |
| `COHERE_API_KEY` | Existing working Cohere key |
| `QDRANT_URL` | Existing HTTPS cloud endpoint; use port `443` |
| `QDRANT_API_KEY` | Qdrant cluster key |
| `MONGO_DB_URL` | MongoDB Atlas connection string |
| `API_PROXY_KEY` | Random shared secret, identical on Vercel |

Allow the backend service's outbound IP addresses in MongoDB Atlas Network Access. The container uses Render's `PORT` automatically; its health check is `/health`. The four PDFs are bundled in the image. Run the bootstrap once from a configured local environment if the Qdrant indexes are not already present.

See [Render Docker deployment](https://render.com/docs/docker).

### 2. Next.js on Vercel

Import this personal repository and grant the GitHub integration access only to this repository. No work organization access is needed.

- Framework: **Next.js**
- Root Directory: **frontend**
- Node.js: **24.x**
- Build/install/output: framework defaults

Add server-side environment variables for Production (and Preview if needed):

| Variable | Value |
| --- | --- |
| `FASTAPI_URL` | Render HTTPS service URL, without a trailing slash |
| `API_PROXY_KEY` | Same secret as the backend |
| `SESSION_SECRET` | A separate random secret, at least 32 characters |

Do not prefix secrets with `NEXT_PUBLIC_`. Deploy, then ask a question, open a citation and reload the page to check history. After environment changes, redeploy. See [Vercel build settings](https://vercel.com/docs/builds/configure-a-build) and [environment variables](https://vercel.com/docs/environment-variables).

The proxy permits up to 240 seconds for the backend and declares a 300-second function duration. Use a Vercel plan/runtime supporting that duration, and consider an always-on backend if cold starts make answers slow. Keep deployment access restricted for a demo: the per-browser limit (10 conversation creations/messages per minute) is not a substitute for login or a global usage budget on a public service.

## Verify

```bash
cd backend
uv run pytest -q
```

```bash
cd frontend
npm test
npm run build
npx playwright install chromium
npm run test:e2e
```

Tests cover conversation ownership, duplicate request locking, failed model calls, upload limits, rate limiting, vehicle filters, reasoning-block exclusion, image normalization, signed cookies and request origins. Unit tests use fake model/database services and do not spend API credits. Browser tests also mock API responses; they cover chat, error recovery, PDF errors and mobile navigation. With Google Chrome already installed, use `PLAYWRIGHT_CHANNEL=chrome npm run test:e2e` instead of downloading Chromium.

## Data and behavior

The bundled PDFs were carried over from the original repository: Hyundai Exter, Hyundai Verna, Tata Nexon (2022), and Tata Punch (BSVI). They retain their original manufacturers' content and rights. Vehicle artwork in the interface is decorative.

Image questions use embedding similarity to retrieve manual illustrations; they do not perform a direct visual diagnosis. Answers display retrieved source pages for verification. Individual selection filters both text and image retrieval. All vehicles retrieves evidence separately from each of the four manuals, using one shared query embedding, so a single handbook cannot crowd the others out. Sources and illustrations retain their vehicle and original PDF page. Combined answers also receive text from those original PDF pages to cross-check incomplete extracted tables. Missing evidence must be reported rather than borrowing another vehicle’s specification.

Only successful question/answer pairs enter history. Images are limited to PNG/JPEG/WebP, 2 MB and 20 megapixels, then resized before model use and storage. Secrets belong in local ignored environment files and hosting dashboards, never Git.
