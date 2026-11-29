import base64
import hmac
import logging
from contextlib import asynccontextmanager
from typing import Annotated
from uuid import UUID

from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, Field
from pymongo import MongoClient
from qdrant_client import QdrantClient

from .config import MANUALS, Settings
from .rag import ModelUnavailable, Rag, normalize_image
from .store import Store

log = logging.getLogger(__name__)
MAX_BODY = 3 * 1024 * 1024


class BodyLimit:
    """Bound request bytes even when Content-Length is absent or incorrect."""
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope['type'] != 'http' or scope['method'] not in ('POST', 'PUT', 'PATCH'):
            return await self.app(scope, receive, send)
        chunks, size = [], 0
        while True:
            message = await receive()
            if message['type'] == 'http.disconnect':
                return
            size += len(message.get('body', b''))
            if size > MAX_BODY:
                return await JSONResponse({'detail': 'Upload is too large. Images must be 2 MB or smaller.'}, 413)(scope, receive, send)
            chunks.append(message.get('body', b''))
            if not message.get('more_body'):
                break
        sent = False

        async def bounded_receive():
            nonlocal sent
            if not sent:
                sent = True
                return {'type': 'http.request', 'body': b''.join(chunks), 'more_body': False}
            return await receive()
        await self.app(scope, bounded_receive, send)


def create_app(settings=None, store=None, rag=None):
    settings = settings or Settings()

    @asynccontextmanager
    async def lifespan(app):
        if store is not None:
            app.state.store, app.state.rag = store, rag
            store.initialize()
            yield
            return
        settings.validate()
        mongo = MongoClient(settings.mongo_url, serverSelectionTimeoutMS=10000)
        qdrant = QdrantClient(url=settings.qdrant_url, api_key=settings.qdrant_key or None, timeout=30)
        app.state.store = Store(mongo.bosch)
        app.state.rag = Rag(settings, qdrant)
        app.state.store.initialize()
        try:
            yield
        finally:
            app.state.rag.close()
            mongo.close()
            qdrant.close()

    app = FastAPI(title='Manual companion API', version='1.0.0', lifespan=lifespan,
                  docs_url=None, redoc_url=None, openapi_url=None)
    app.add_middleware(BodyLimit)

    @app.exception_handler(Exception)
    async def unexpected(request, exc):
        log.error('Request failed: %s', type(exc).__name__)
        return JSONResponse({'detail': 'The service is temporarily unavailable. Please try again.'}, status_code=503)

    def owner(x_api_key: Annotated[str | None, Header()] = None,
              x_session_id: Annotated[str | None, Header()] = None):
        if not settings.proxy_key or not hmac.compare_digest(x_api_key or '', settings.proxy_key):
            raise HTTPException(401, 'Unauthorized')
        try:
            return str(UUID(x_session_id or ''))
        except ValueError:
            raise HTTPException(401, 'Invalid session')

    Session = Annotated[str, Depends(owner)]

    def owned(session, ident):
        thread = app.state.store.get(session, str(ident))
        if thread is None:
            raise HTTPException(404, 'Conversation not found')
        return thread

    @app.get('/health')
    def health():
        return {'status': 'ok'}

    @app.get('/manuals')
    def manuals(session: Session):
        return [{'id': ident, **{k: v for k, v in manual.items() if k != 'file'}} for ident, manual in MANUALS.items()]

    @app.get('/conversations')
    def conversations(session: Session):
        return app.state.store.list(session)

    class NewConversation(BaseModel):
        manual_id: str

    @app.post('/conversations', status_code=201)
    def create(body: NewConversation, session: Session):
        if body.manual_id != 'all' and body.manual_id not in MANUALS:
            raise HTTPException(422, 'Select a supported vehicle')
        if not app.state.store.rate_allowed(session):
            raise HTTPException(429, 'Please wait a minute before creating another conversation.')
        return app.state.store.create(session, body.manual_id)

    @app.get('/conversations/{ident}/messages')
    def history(ident: UUID, session: Session):
        owned(session, ident)
        return app.state.store.flattened_history(str(ident))

    class NewMessage(BaseModel):
        message: str = Field(default='', max_length=4000)
        image: str | None = Field(default=None, max_length=2_800_000)

    @app.post('/conversations/{ident}/messages')
    def chat(ident: UUID, body: NewMessage, session: Session):
        thread = owned(session, ident)
        question = body.message.strip()
        if not question and not body.image:
            raise HTTPException(422, 'Enter a question or attach an image')
        try:
            image_uri, preview = normalize_image(body.image)
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from None
        database = app.state.store
        if not database.rate_allowed(session):
            raise HTTPException(429, 'Please wait a minute before asking another question.')
        if not database.acquire(session, str(ident)):
            raise HTTPException(409, 'An answer is already being prepared for this conversation.')
        try:
            answer = app.state.rag.answer(question, thread['manual_id'], image_uri, database.flattened_history(str(ident)))
            return database.save_turn(str(ident), question or 'Explain this image', preview, answer)
        except ModelUnavailable as exc:
            raise HTTPException(503, str(exc)) from None
        finally:
            database.release(session, str(ident))

    @app.delete('/conversations/{ident}', status_code=204)
    def delete(ident: UUID, session: Session):
        owned(session, ident)
        if not app.state.store.delete(session, str(ident)):
            raise HTTPException(409, 'Wait for the current answer before deleting this conversation.')
        return Response(status_code=204)

    @app.get('/images/{image_id}')
    def image(image_id: str, session: Session):
        if len(image_id) > 200:
            raise HTTPException(404, 'Image not found')
        item = app.state.store.images.find_one({'file_name': image_id}, {'encoded_val': 1})
        if not item:
            raise HTTPException(404, 'Image not found')
        return Response(base64.b64decode(item['encoded_val']), media_type='image/png',
                        headers={'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff'})

    @app.get('/manuals/{manual_id}/pages/{page}')
    def page_image(manual_id: str, page: int, session: Session):
        import pymupdf
        if manual_id not in MANUALS or page < 0:
            raise HTTPException(404, 'Page not found')
        with pymupdf.open(settings.manual_dir / MANUALS[manual_id]['file']) as document:
            if page >= len(document):
                raise HTTPException(404, 'Page not found')
            target = document[page]
            pixmap = target.get_pixmap(matrix=pymupdf.Matrix(1100 / target.rect.width, 1100 / target.rect.width), alpha=False)
            return Response(pixmap.tobytes('png'), media_type='image/png',
                            headers={'Cache-Control': 'private, max-age=86400', 'X-Page-Count': str(len(document))})
    return app


app = create_app()
