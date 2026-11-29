# Manual — your car, understood

A Next.js + FastAPI rebuild of [bosch_hackathon](https://github.com/Sriram-Subramanian-02/bosch_hackathon). Start with **All vehicles** to chat across all four handbooks or compare models; select a specific vehicle for focused answers. Ask questions about vehicle handbooks, attach an image to find similar manual illustrations, and open original PDF pages beside cited answers.

## Architecture

Browser → Next.js on Vercel → FastAPI container → Cohere, Qdrant Cloud and MongoDB Atlas.

- **Frontend:** Next.js App Router, React, TypeScript, responsive vehicle selector, chat history, image uploads and PDF reference panel.
- **Backend:** FastAPI, vehicle-filtered multi-query retrieval with Reciprocal Rank Fusion (RRF), Cohere answer generation and PyMuPDF page rendering. No Streamlit or Poppler dependency.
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

Tests cover RRF ranking and deduplication, query-expansion fallback, embedding batch validation, per-vehicle retrieval, conversation ownership, duplicate request locking, failed model calls, upload limits, rate limiting, reasoning-block exclusion, image normalization, signed cookies and request origins. Unit tests use fake model/database services and do not spend API credits. Browser tests also mock API responses; they cover chat, error recovery, PDF errors and mobile navigation. With Google Chrome already installed, use `PLAYWRIGHT_CHANNEL=chrome npm run test:e2e` instead of downloading Chromium.

## How retrieval and generation work

This is **retrieval-augmented generation (RAG)**: find evidence in the manuals first, then ask the language model to answer using that evidence. Retrieval does not train or fine-tune the answer model.

```mermaid
flowchart LR
    Q[Question and recent context] --> E[Original plus up to 3 query rewrites]
    E --> B[Batch query embeddings]
    B --> S[Qdrant search per query and vehicle]
    S --> R[RRF per vehicle]
    R --> C[Passages and source metadata]
    C --> A[Cohere answer with citations]
    P[Original PDF page text for all-vehicle answers] --> A
    I[Uploaded image embedding] --> V[Similar manual illustrations]
    V --> Q
    V --> C
```

### Query expansion and Reciprocal Rank Fusion

The retrieval query combines the current question, up to two recent user questions, the selected vehicle when applicable, and a matching illustration's description for image uploads. Cohere generates up to three alternate search queries. For example, “What pressure should my Nexon's tyres have?” might also become “Tata Nexon recommended cold tyre inflation pressure.” These are search rewrites, not generated answers.

The original query always remains first. Blank, duplicate and oversized rewrites are discarded. If generation times out after 20 seconds, fails, or returns malformed/truncated JSON, retrieval continues with the original query. All valid queries are embedded in one request.

Each query retrieves up to 10 candidates per selected vehicle from `owners_manual_chunks`. RRF combines their ranked lists using:

```text
score(point) = sum(1 / (60 + rank))
```

Ranks start at 1. A point gets one vote per query and is identified by its Qdrant point ID. A passage at ranks 2 and 3 scores about `0.032`, beating a passage seen only at rank 1 (`0.0164`). Ties preserve first-seen order, favoring the original query. Raw vector similarity scores are not added together.

Fusion runs separately for each vehicle: keep up to 8 passages for a single vehicle, or up to 4 per vehicle in **All vehicles**. With four queries and four vehicles, this is at most 16 text searches, with four running concurrently. This preserves evidence for every selected handbook. It does not guarantee relevant evidence exists for every vehicle.

RRF adds a query-generation model call, more query embeddings and more searches compared with single-query retrieval. It can recover passages missed by one phrasing, but an evaluation set is still needed to measure answer-quality gains. There is **no dedicated Cohere Rerank/cross-encoder stage**, no lexical/BM25 search, and no HyDE. [HyDE](https://arxiv.org/abs/2212.10496) generates a hypothetical document/answer and embeds that document; this app embeds rewritten questions instead.

Implementation: [query expansion and retrieval](backend/app/rag.py), [RRF scoring](backend/app/retrieval.py), [retrieval tests](backend/tests/test_retrieval.py).

### Indexing, chunking and embeddings

The index is produced by the original repository's [rebuild script](https://github.com/Sriram-Subramanian-02/bosch_hackathon/blob/master/rebuild_index.py), using extracted CSVs and their PDFs. This app consumes those collections; enabling RRF requires no re-embedding.

- Text is split into at most **3,500 characters with 300-character overlap**, preserving nearby context across boundaries. Tables and image descriptions are also indexed with vehicle, PDF page and image-ID metadata.
- The source inventory produces **4,491 document points** (1,332 text, 206 table and 2,953 image-description records), plus **2,953 image points** in a separate collection.
- Cohere `embed-v5.0-pro` embeds documents/images with `search_document`; `embed-v5.0-fast` embeds queries with `search_query`. Both use the same 2,048-dimensional space and cosine similarity in Qdrant.
- **Semantic chunking is historical notebook work**, not the maintained rebuild strategy. Semantic chunking chooses boundaries using changes in meaning; the current splitter uses character bounds and overlap.
- The rebuild reuses existing image descriptions from CSVs; it does not regenerate them. Stable point IDs and a SQLite embedding cache support resumable ingestion. That ingestion cache is separate from chat history.

### How images and original pages are retrieved

Qdrant stores vectors and payload metadata, including image descriptions and IDs. The display images themselves are normalized RGB PNGs, stored as base64 strings in MongoDB `bosch.images_v1` under `encoded_val`. Qdrant's `image_id`/`image_ids` values join to MongoDB's `file_name` field.

For a **text question**, RRF can retrieve text, a table, or an image description. The app follows associated image IDs to display up to two illustrations for one vehicle or one per vehicle in All vehicles. These are associated illustrations; there is no separate image reranker or relevance threshold in this app.

For an **image upload**, the backend embeds the normalized image and searches `owners_manual_images`: up to two matches for one vehicle or one per vehicle across all four. The highest-scoring match's description informs text query expansion; the matched illustrations also enter the answer's evidence. This is similarity search against manual illustrations, not direct visual diagnosis. Image rankings are not fused with text rankings because they represent different searches.

Original PDF page previews come from the bundled PDFs, rendered by PyMuPDF on demand. Source identity includes both vehicle and zero-based PDF page, so page 26 in two manuals remains two separate citations. All-vehicles answers also receive text extracted directly from cited PDF pages to cross-check table values and qualifiers. The final model is instructed to cite evidence and acknowledge missing or ambiguous specifications; citations remain available for user verification.

### Conversation context

MongoDB persists successful question/answer pairs and upload previews. The final answer receives the last six messages; retrieval includes up to two recent user questions from that window. This provides bounded follow-up context. The new app does **not** reuse answers through the old Streamlit FAISS semantic cache, and does not use its separate probing, table-reconstruction or image-selection model calls.

## Data and behavior

The bundled PDFs were carried over from the original repository: Hyundai Exter, Hyundai Verna, Tata Nexon (2022), and Tata Punch (BSVI). They retain their original manufacturers' content and rights. Vehicle artwork in the interface is decorative.

Image questions use embedding similarity to retrieve manual illustrations; they do not perform a direct visual diagnosis. Answers display retrieved source pages for verification. Individual selection filters both text and image retrieval. All vehicles searches and fuses evidence separately for each handbook, sharing the batch of query embeddings across vehicles. Sources and illustrations retain their vehicle and original PDF page. Combined answers also receive text from those original PDF pages to cross-check incomplete extracted tables. Missing evidence must be reported rather than borrowing another vehicle’s specification.

Only successful question/answer pairs enter history. Images are limited to PNG/JPEG/WebP, 2 MB and 20 megapixels, then resized before model use and storage. Secrets belong in local ignored environment files and hosting dashboards, never Git.
