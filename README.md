# Manual — Your Car, Understood

A conversational assistant for vehicle owner manuals, built with Next.js, FastAPI, Cohere, Qdrant and MongoDB.

Ask questions about one vehicle, compare all four supported vehicles, upload an image to find similar manual illustrations, and inspect original PDF pages behind an answer.

This application builds on the data and ingestion tools in [bosch_hackathon](https://github.com/Sriram-Subramanian-02/bosch_hackathon).

## Supported manuals

| Vehicle | Bundled handbook |
| --- | --- |
| Hyundai Exter | Hyundai Exter owner manual |
| Hyundai Verna | Next Gen Verna owner manual |
| Tata Nexon | Nexon owner manual, 2022 |
| Tata Punch | Punch BSVI owner manual |

Answers reflect these documents. Specifications may differ for other model years, variants or markets.

## Features

- Chat with an individual vehicle's manual.
- Use **All vehicles** for questions and comparisons across four manuals.
- Retrieve evidence using multiple query formulations and Reciprocal Rank Fusion.
- Upload an image to find similar illustrations in the manuals.
- View related illustrations and original PDF pages.
- Continue or delete saved conversations.
- Register with an email and password and access your conversations across browsers and devices.
- Use the responsive interface on desktop and mobile.
- Click the Manual logo to return to a fresh All vehicles conversation in the same tab.

## Architecture

```mermaid
flowchart TD
    Browser[Browser] --> Next[Next.js frontend and API proxy]
    Next --> AuthDB[MongoDB accounts and sessions]
    Next --> API[FastAPI backend]
    API --> Cohere[Cohere query generation, embeddings and answers]
    API --> Qdrant[Qdrant vector collections]
    API --> Mongo[MongoDB conversations and display images]
    API --> PDFs[Bundled PDFs rendered with PyMuPDF]
```

The browser calls the Next.js API proxy. The proxy forwards authenticated requests to FastAPI, which performs retrieval, answer generation, image lookup and PDF rendering. Database credentials and provider API keys remain on the server.

| Component | Technology | Responsibility |
| --- | --- | --- |
| Interface | Next.js, React, TypeScript | Chat, vehicle selection and source viewer |
| Authentication | Better Auth, email/password, MongoDB | Account sign-in and revocable sessions |
| API proxy | Next.js server routes | Validate account sessions and forward backend requests |
| Backend | FastAPI | Retrieval and application services |
| Language model | Cohere | Query rewriting and grounded answer generation |
| Vector database | Qdrant | Similarity search over text and images |
| Document database | MongoDB | Conversations and display images |
| PDF processing | PyMuPDF | Original-page text extraction and rendering |

## Technical concepts

| Technique | Current use |
| --- | --- |
| Retrieval-Augmented Generation — RAG | Retrieve manual evidence before generating an answer |
| Dense semantic search | Find related content using embeddings |
| Multiple query generation | Original retrieval query plus up to three rewrites |
| Reciprocal Rank Fusion — RRF | Combine query rankings separately for each vehicle |
| Image embedding search | Find similar manual illustrations for uploaded images |
| Character-based chunking with overlap | Used by the maintained index rebuild |
| Semantic chunking | Implemented in historical notebooks in the original repository |

Semantic search and semantic chunking are different concepts. Semantic search finds related content using embeddings. Semantic chunking uses changes in meaning to decide where documents should be split.

## How a question becomes an answer

### 1. Build the retrieval context

The latest question defines the search topic. When conversation history or an uploaded-image match is available, a short Cohere call resolves the question into a standalone query. The last six messages are supplied separately as context, only to resolve references such as “How do I activate it?” or “What about the rear tyres?”. A self-contained question such as “Where is the VIN?” should stay on that topic even after discussing child locks.

The selected vehicle scopes retrieval, and an uploaded illustration's description can help resolve an image-related question. Earlier questions are never concatenated into the search query. If resolution fails, times out after 20 seconds, or returns invalid/truncated output, retrieval uses the latest question alone; an ambiguous follow-up may then need clarification.

### 2. Generate multiple search queries

Cohere generates up to three alternate formulations of the standalone retrieval query. That query is always retained.

```text
Original:
What pressure should my Nexon's tyres have?

Possible rewrites:
Tata Nexon recommended cold tyre inflation pressure
Tata Nexon tyre pressure specifications by tyre size
Tata Nexon front and rear tyre inflation recommendations
```

The prompt asks the model to preserve vehicle names, sizes, variants, units and load conditions without inventing facts. The generated text is used as search queries, not as answer evidence.

Blank, duplicate and oversized rewrites are discarded. Query generation uses a 20-second request timeout. If it fails or returns malformed/truncated output, retrieval continues with the original query.

Query resolution, expansion and illustration selection request [structured JSON output](https://docs.cohere.com/docs/structured-outputs) with explicit schemas. They use a bounded reasoning budget and parse only the final text block; reasoning blocks are never used as queries or displayed. Invalid or truncated output follows each step's fallback.

### 3. Embed and search

All valid search queries are embedded in one Cohere request.

For each query and selected vehicle, Qdrant retrieves up to 10 candidates from `owners_manual_chunks`. This collection contains text passages, tables and image descriptions. Vehicle filtering uses `metadata.car_name`.

### 4. Combine results with Reciprocal Rank Fusion

Different formulations can retrieve different passages. RRF combines their ranked result lists:

```text
RRF score(point) = sum(1 / (60 + rank))
```

Ranks start at one. A point contributes at most once per query, and duplicate results are identified by Qdrant point ID.

| Passage | Query 1 rank | Query 2 rank | RRF score |
| --- | --- | --- | --- |
| A | 1 | Absent | 1/61 = 0.0164 |
| B | 2 | 3 | 1/62 + 1/63 = 0.0320 |

Passage B ranks higher because both queries retrieve it near the top. RRF aggregates ranks rather than adding raw vector similarity scores. Ties preserve first-seen order, favoring the original query.

| Scope | Passages retained |
| --- | --- |
| One vehicle | Up to 8 |
| All vehicles | Up to 4 per vehicle |

Fusion runs independently for each vehicle. A handbook with many similar passages therefore cannot consume another vehicle's evidence budget. With four queries and four vehicles, retrieval performs at most 16 text searches, with up to four running concurrently.

Implementation: [query expansion and retrieval](backend/app/rag.py), [RRF scoring](backend/app/retrieval.py), [retrieval tests](backend/tests/test_retrieval.py).

### 5. Generate a grounded answer

The answer model receives selected passages, source metadata and the last six conversation messages. For All vehicles, it also receives text extracted directly from cited PDF pages to help cross-check incomplete table summaries.

The prompt asks it to:

- Base vehicle-specific claims on supplied evidence.
- Identify the vehicle associated with each specification.
- Cite source numbers.
- Preserve tyre sizes, variants, units and load conditions.
- Acknowledge missing or ambiguous evidence.
- Avoid applying one vehicle's specification to another.

Prompt instructions reduce errors but do not guarantee factual accuracy. Original PDF pages remain available for verification.

## Indexing and chunking

This repository consumes an existing index. The maintained ingestion tools live in the original repository's [rebuild script](https://github.com/Sriram-Subramanian-02/bosch_hackathon/blob/master/rebuild_index.py).

### Current rebuild strategy

The rebuild uses extracted CSV data and original PDFs. Text is split into chunks of at most 3,500 characters with 300-character overlap, preferring a word boundary where possible. Overlap preserves some context between adjacent chunks. Tables and existing image descriptions are indexed as separate records.

Metadata includes vehicle name, zero-based PDF page, chunk type, source PDF and associated image IDs. The rebuild reuses image descriptions already present in the CSVs; generating new descriptions is a separate operation.

### Semantic chunking experiments

The original repository includes notebooks using LangChain's `SemanticChunker` with percentile-based thresholds. That approach embeds sentence groups and uses changes in similarity to identify topic boundaries.

These notebooks document an earlier experimental approach. The maintained rebuild uses character bounds and overlap; the current index should not be described as semantically chunked.

### Models and vector configuration

| Purpose | Configured default |
| --- | --- |
| Document and image indexing | `embed-v5.0-pro` |
| Query embeddings | `embed-v5.0-fast` |
| Query rewriting and answers | `command-a-plus-05-2026` |
| Vector dimensions | 2,048 |
| Similarity metric | Cosine |

Document inputs use `search_document`; queries use `search_query`. The configured document and query models share an embedding space. Changing a model name alone does not migrate existing vectors; verify embedding compatibility before changing configuration.

| Collection | Content | Records produced by the current source inventory |
| --- | --- | --- |
| `owners_manual_chunks` | Text, tables and image descriptions | 4,491 |
| `owners_manual_images` | Visual image embeddings | 2,953 |

Document records comprise 1,332 text passages, 206 tables and 2,953 image descriptions. These are source-inventory counts, not a live health check. Enabling RRF does not require rebuilding these embeddings.

## How images are stored and retrieved

### Storage

| Representation | Storage |
| --- | --- |
| Visual embedding | Qdrant `owners_manual_images` |
| Searchable text description | Qdrant `owners_manual_chunks` |
| Display image bytes | MongoDB `bosch.images_v1` |
| Original page | Bundled PDF |

Display images are normalized RGB PNGs stored as base64 strings in MongoDB's `encoded_val` field. Qdrant metadata contains `image_id` or `image_ids`; these values match MongoDB's `file_name` field. An embedding cannot reconstruct the original illustration.

### Images associated with a text question

RRF retrieves passages, tables or image descriptions. Their image IDs become illustration candidates, not automatic display choices. A text or table record can link every image on its page, including unrelated illustrations.

After generating the answer, the backend loads each candidate's individual `Image` description from `owners_manual_chunks`, matching image ID, vehicle and page. It asks the existing Cohere chat model to select only illustrations that directly help answer the standalone question, preferring evidence cited in the answer. A cited page alone does not qualify every image on that page.

Selection is bounded to 64 candidates and a 20-second model request. Returned candidate numbers are validated and deduplicated; the interface displays at most two illustrations for one vehicle, or one per vehicle in All vehicles. Missing descriptions, irrelevant candidates, invalid model output or an unavailable selection service produce zero images while preserving the answer and page citations. Selected IDs load display bytes from MongoDB. This is an image relevance selection step, not a dedicated passage reranker.

### Uploaded images

The backend validates the upload, converts it to RGB, resizes it to fit within 1,024 × 1,024 pixels, generates an image query embedding and searches the visual collection with vehicle filters.

The highest-scoring match's description can help resolve an image-related question, and matched illustration evidence also enters answer generation. Image search retrieves up to two matches for one vehicle or one per vehicle in All vehicles. Image rankings remain separate from text RRF rankings. Matched illustrations still pass the same description-based relevance selection before display.

This is similarity search against manual illustrations, not direct visual diagnosis of a vehicle or fault.

## Citations and PDF pages

Each source identifies both a vehicle and a zero-based PDF page. The interface displays page numbers starting at one. The same page number in two manuals remains two separate sources.

Clicking a source opens an original page rendered by PyMuPDF. PDF page numbers may differ from page numbers printed inside the handbook.

## Conversation context and caching

MongoDB stores successful user/assistant turns and upload previews in separate collections:

- `manual_conversations_v2`
- `manual_messages_v2`
- `manual_rate_limits_v2`

The final answer receives the last six messages. Retrieval resolves the current question using that window only when needed for context, then searches with the standalone question and its rewrites. Each new question still runs retrieval and generation.

The original Streamlit application has a FAISS semantic answer cache that can reuse answers for similar questions. That cache belongs to the Streamlit pipeline. The shared ingestion toolkit also uses `.data/embeddings.sqlite` to reuse document/image embeddings during rebuilds. Conversation history, semantic answer caching and ingestion caching serve different purposes.

## Email/password sign-in and account isolation

Better Auth runs in Next.js and handles email/password registration and sign-in. Registration signs the user in immediately. Passwords must contain 12–128 characters, enforced on the server as well as in the form. Better Auth hashes passwords with scrypt and a unique random salt; plaintext passwords are never stored in MongoDB or returned in API responses. The app stores authentication data in separate collections in the `bosch` database:

- `manual_auth_users`: profile and stable UUID used for conversation ownership.
- `manual_auth_credentials`: password hashes with `providerId: credential`, linked to the user by `userId`. Email addresses live in `manual_auth_users`; the user record does not contain a password.
- `manual_auth_sessions`: revocable sessions, expiring after seven days and refreshed after one day of activity.
- `manual_auth_verifications`: reserved for authentication verification tokens when email delivery is configured.
- `manual_auth_rate_limits`: shared authentication request counters.

The browser receives an HttpOnly session cookie, marked Secure on HTTPS. Next.js checks the session against MongoDB for both the chat page and every proxied API request; a cookie alone is insufficient. Signed-out requests receive a sign-in redirect or API `401`. Sign-out revokes the stored session. Successful authentication requires a valid stored session and an application-generated UUID. Email ownership is not verified: new users retain `emailVerified: false`. An email delivery service is needed before enabling verification and self-service forgotten-password recovery; neither is offered by the current UI.

The proxy passes the authenticated account UUID as `X-Session-ID`, alongside the server-only `API_PROXY_KEY`. It ignores browser-supplied owner headers. FastAPI uses the UUID to enforce conversation ownership. Signing back in to the same account restores access to that account's saved conversations, including on another device.

Old anonymous-browser conversations and legacy Streamlit conversations are not automatically assigned to email/password accounts. Google sign-in is disabled. Existing Google-only records are retained, and registering the same email cannot overwrite an existing account or set its password. Such accounts need a controlled migration or verified password-reset flow before password login can be used. Stored conversations remain until deleted, and the newest 100 turns are displayed. Rotating `SESSION_SECRET` invalidates session cookies; treat it as persistent application configuration.

Other controls include origin validation for authentication and chat mutations, 10 login attempts and 5 registrations per minute per IP, a per-account limit of 10 conversation creations/messages per minute and a per-conversation generation lock. There is no anonymous sign-in bypass. On Vercel the limiter uses the platform-supplied IP header; local development uses a shared counter.

Uploads accept PNG, JPEG and WebP, limited to 2 MB and 20 megapixels. Account authentication and per-account limits do not impose a global provider-spending cap.

## Repository map

| Path | Purpose |
| --- | --- |
| [frontend/components/companion.tsx](frontend/components/companion.tsx) | Chat, vehicle selection, images and source panel |
| [frontend/app/api](frontend/app/api) | Browser-to-backend API proxy |
| [frontend/lib/auth-config.ts](frontend/lib/auth-config.ts) | Password, session and authentication policy |
| [frontend/lib/auth.ts](frontend/lib/auth.ts) | MongoDB adapter and server-side session validation |
| [frontend/components/sign-in.tsx](frontend/components/sign-in.tsx) | Email/password registration and sign-in screen |
| [backend/app/main.py](backend/app/main.py) | FastAPI endpoints and request controls |
| [backend/app/rag.py](backend/app/rag.py) | Query expansion, retrieval and generation |
| [backend/app/retrieval.py](backend/app/retrieval.py) | Reciprocal Rank Fusion |
| [backend/app/store.py](backend/app/store.py) | Conversation and display-image storage |
| [backend/app/bootstrap.py](backend/app/bootstrap.py) | Collection checks and vehicle-filter indexes |
| [backend/manuals](backend/manuals) | Original handbooks |
| [render.yaml](render.yaml) | Backend deployment configuration |

## Local setup

Use Python 3.12, Node.js 24 and [uv](https://docs.astral.sh/uv/).

### 1. Configure environment files

On first setup:

```bash
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env.local
```

Do not overwrite existing environment files containing working credentials.

| Backend variable | Purpose |
| --- | --- |
| `COHERE_API_KEY` | Embedding and generation access |
| `QDRANT_URL` | Qdrant endpoint |
| `QDRANT_API_KEY` | Qdrant authentication, when enabled |
| `MONGO_DB_URL` | MongoDB connection string |
| `API_PROXY_KEY` | Shared secret used by Next.js and FastAPI |
| `EMBED_QUERY_MODEL` | Query embedding model |
| `COHERE_CHAT_MODEL` | Query-generation and answer model |
| `QDRANT_COLLECTION_NAME` | Document collection |
| `QDRANT_IMAGE_COLLECTION_NAME` | Visual image collection |

| Frontend server variable | Local value or purpose |
| --- | --- |
| `FASTAPI_URL` | `http://127.0.0.1:8001` |
| `API_PROXY_KEY` | Same secret as the backend |
| `SESSION_SECRET` | Persistent secret of at least 32 characters for session signatures |
| `BETTER_AUTH_URL` | `http://localhost:3000`; deployed frontend origin in production |
| `MONGO_DB_URL` | Atlas connection string; authentication uses separate collections in `bosch` |

Use random secrets of at least 32 characters. Generate each separately:

```bash
python3 -c 'import secrets; print(secrets.token_urlsafe(48))'
```

Keep secrets in ignored environment files or hosting configuration. Never prefix them with `NEXT_PUBLIC_`.

### Authentication setup

Set the frontend's `MONGO_DB_URL`, `SESSION_SECRET` and `BETTER_AUTH_URL`. MongoDB must allow connections from the frontend host as well as the backend host. Better Auth creates its MongoDB collections and indexes; no SQL migration is required. Use MongoDB Atlas or a replica set for registration transactions.

Open the application, choose **Create an account**, and enter your name, email address and password. The application normalizes email case and rejects duplicate registrations without replacing the stored password. Returning users sign in with the same email/password. No Google OAuth credentials or external identity provider are required. Restart Next.js after changing authentication configuration.

With `npm run dev`, authentication accepts HTTP/HTTPS origins on any port for `localhost`, `127.0.0.1` and `[::1]`, including embedded previews. The chat proxy also accepts these local port changes when its request host is loopback. This exception applies only to `NODE_ENV=development`; production authentication continues to trust only `BETTER_AUTH_URL`. Lookalike domains and LAN addresses are not included.

This setup does not send emails. Add an email provider before enabling email verification or forgotten-password recovery; do not implement password recovery based only on knowing an email address.

Reference: [Better Auth email/password authentication](https://better-auth.com/docs/authentication/email-password).

### 2. Start FastAPI

```bash
cd backend
uv sync --frozen
uv run python -m app.bootstrap
uv run uvicorn app.main:app --host 127.0.0.1 --port 8001
```

Bootstrap checks collection dimensions and creates missing vehicle-filter indexes. Existing populated collections are required; bootstrap does not rebuild embeddings. Allow the machine's network access to MongoDB Atlas.

### 3. Start Next.js

In another terminal:

```bash
cd frontend
npm ci
npm run dev
```

Open [localhost:3000](http://localhost:3000). API health is available at [127.0.0.1:8001/health](http://127.0.0.1:8001/health).

Alternatively, with environment files configured:

```bash
docker compose up --build
```

## Deployment

The repository includes a Vercel configuration for the frontend and a Render Blueprint for the backend.

### FastAPI backend

Use `render.yaml`, or deploy [backend/Dockerfile](backend/Dockerfile) with `backend` as its Docker context. Configure the backend environment variables listed above. The container uses the hosting service's `PORT`; `/health` is its health endpoint. The four PDFs are included in the backend image.

For MongoDB Atlas, allow the backend's outbound IP addresses in Network Access. Run the Qdrant bootstrap from a configured environment if required filter indexes are missing. For Qdrant Cloud, use its HTTPS endpoint with explicit port `443`.

Deployment reference: [Render Docker services](https://render.com/docs/docker).

### Next.js frontend

Import the repository into Vercel with:

- Framework: Next.js.
- Root directory: `frontend`.
- Node.js: 24.x.
- Server-side variables: `FASTAPI_URL`, `API_PROXY_KEY`, `SESSION_SECRET`, `BETTER_AUTH_URL`, `MONGO_DB_URL`.

Set `FASTAPI_URL` to the deployed backend HTTPS URL. The shared `API_PROXY_KEY` must match the backend value. Redeploy after environment changes.

Set `BETTER_AUTH_URL` to the deployed **frontend** HTTPS origin. Allow MongoDB access from both deployment environments. No OAuth redirect registration is needed. Google client environment variables can be removed; they are no longer read by the application.

The proxy has a 240-second backend timeout and declares a 300-second function duration. Check that the selected hosting runtime supports these settings. Cold starts and provider latency contribute to response time.

After deployment, verify account creation, password sign-in, a question, a citation, an illustration, persisted conversation history and sign-out. Add global usage controls if needed before wider use.

References: [Vercel build settings](https://vercel.com/docs/builds/configure-a-build), [environment variables](https://vercel.com/docs/environment-variables).

## Tests

Backend:

```bash
cd backend
uv run pytest -q
```

Frontend:

```bash
cd frontend
npm test
npm run build
npx playwright install chromium
npm run test:e2e
```

With Google Chrome already installed:

```bash
PLAYWRIGHT_CHANNEL=chrome npm run test:e2e
```

Unit tests use mocked providers and database adapters. They cover RRF, query-generation and standalone-question fallback, embedding validation, vehicle filtering, image selection validation, conversation ownership, request limits, session expiry/revocation, salted password hashing, valid/invalid login, duplicate registration, password bounds, authentication rate limits and origin validation. The child-lock → VIN regression checks that the search stays on the latest topic and earlier lock/key-fob images are excluded even when they appear first in retrieved evidence.

Browser tests require configured local frontend secrets/MongoDB and a running FastAPI backend. They create isolated test users and signed sessions in the real authentication collections and remove their test users, credentials, sessions and conversations afterward. Chat UI tests mock answer responses; the account-isolation test creates a real empty conversation, checks cross-account denial and signs out. No application test bypass exists. These tests do not spend model-provider credits or benchmark retrieval accuracy. The registration browser test uses the real signup/login endpoints and MongoDB, confirms hashed credential storage, checks password confirmation and incorrect-password errors, and verifies that the same conversation remains accessible after signing out and back in.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| Answer service unavailable | FastAPI health, provider access and backend logs |
| Unauthorized backend request | Matching `API_PROXY_KEY` values |
| Qdrant filter error | Bootstrap and collection configuration |
| MongoDB connection failure | Connection string, database permissions and network access |
| Missing illustration | Matching Qdrant image ID and MongoDB `file_name` |
| Cannot create account | Use a valid email, matching 12–128 character passwords and a name; existing accounts cannot be registered again |
| Too many sign-in attempts | Wait a minute; local development shares one rate-limit counter |
| Address not allowed for sign-in | Use `npm run dev` for changing localhost preview ports; production must use the configured `BETTER_AUTH_URL` |
| Sign-in unavailable | Frontend MongoDB access, matching `BETTER_AUTH_URL` and persistent `SESSION_SECRET` |
| Old conversations disappear | Sign in with the same account; old anonymous histories are not migrated |
| Incomplete specification | Original PDF variant and table headings |
| Slow answer | Query generation, provider latency and all-vehicle workload |

## Limitations and data rights

RRF increases query coverage at the cost of an extra generation call, more query embeddings and more searches. Its accuracy benefit needs measurement against representative questions.

Standalone-question resolution (when context is present) and illustration selection (when described candidates exist) each add an optional model call. These decisions remain model judgments; they reduce topic carryover and unrelated images but do not guarantee relevance. No embedding rebuild is needed for these steps.

Source extraction can lose table structure or produce incomplete image descriptions. The answer model can still misinterpret evidence. Verify specifications against the original handbook.

The bundled manuals retain their manufacturers' content and rights. Vehicle artwork in the interface is decorative.
