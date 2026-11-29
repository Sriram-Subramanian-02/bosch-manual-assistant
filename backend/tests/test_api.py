from types import SimpleNamespace
from uuid import uuid4
from unittest.mock import Mock

import mongomock
import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from app.rag import ModelUnavailable, normalize_image
from app.store import Store


@pytest.fixture
def setup():
    settings = Settings()
    settings.proxy_key = 'test-key-' * 8
    store = Store(mongomock.MongoClient().bosch)
    rag = Mock()
    rag.answer.return_value = {'content': 'An answer [1]', 'sources': [], 'images': []}
    with TestClient(create_app(settings, store, rag)) as client:
        yield client, settings, store, rag


def headers(settings, owner=None):
    return {'X-API-Key': settings.proxy_key, 'X-Session-ID': owner or str(uuid4())}


def test_proxy_authentication_is_required(setup):
    client, settings, _, _ = setup
    assert client.get('/conversations').status_code == 401
    assert client.get('/conversations', headers={**headers(settings), 'X-API-Key': 'wrong'}).status_code == 401
    assert client.get('/conversations', headers={**headers(settings), 'X-Session-ID': 'not-a-session'}).status_code == 401


def test_history_and_mutations_are_isolated_by_owner(setup):
    client, settings, store, rag = setup
    a, b = headers(settings), headers(settings)
    thread = client.post('/conversations', headers=a, json={'manual_id': 'exter'}).json()
    route = f"/conversations/{thread['id']}"
    assert client.post(route + '/messages', headers=a, json={'message': 'Tyre pressure?'}).status_code == 200
    assert len(client.get(route + '/messages', headers=a).json()) == 2
    assert client.get('/conversations', headers=b).json() == []
    assert client.get(route + '/messages', headers=b).status_code == 404
    assert client.post(route + '/messages', headers=b, json={'message': 'read history'}).status_code == 404
    assert client.delete(route, headers=b).status_code == 404
    assert rag.answer.call_count == 1
    assert client.delete(route, headers=a).status_code == 204
    assert store.messages.count_documents({}) == 0


def test_failed_answer_preserves_history_and_releases_lock(setup):
    client, settings, store, rag = setup
    owner = headers(settings)
    thread = client.post('/conversations', headers=owner, json={'manual_id': 'punch'}).json()
    route = f"/conversations/{thread['id']}/messages"
    rag.answer.side_effect = ModelUnavailable('Try again')
    assert client.post(route, headers=owner, json={'message': 'Hello'}).status_code == 503
    assert client.get(route, headers=owner).json() == []
    assert 'busy_until' not in store.threads.find_one({'_id': thread['id']})


def test_invalid_manual_empty_message_and_upload_limits(setup):
    client, settings, _, rag = setup
    owner = headers(settings)
    assert client.post('/conversations', headers=owner, json={'manual_id': '../../etc/passwd'}).status_code == 422
    thread = client.post('/conversations', headers=owner, json={'manual_id': 'verna'}).json()
    route = f"/conversations/{thread['id']}/messages"
    assert client.post(route, headers=owner, json={'message': '  '}).status_code == 422
    assert client.post(route, headers=owner, json={'image': 'data:image/png;base64,notanimage'}).status_code == 422
    assert client.post(route, headers=owner, content=b'x' * (3 * 1024 * 1024 + 1)).status_code == 413
    assert client.get('/manuals/exter/pages/-1', headers=owner).status_code == 404
    rag.answer.assert_not_called()


def test_rate_limit_bounds_paid_requests(setup):
    client, settings, _, rag = setup
    owner = headers(settings)
    thread = client.post('/conversations', headers=owner, json={'manual_id': 'exter'}).json()
    for _ in range(9):
        assert client.post(f"/conversations/{thread['id']}/messages", headers=owner, json={'message': 'Question'}).status_code == 200
    assert client.post(f"/conversations/{thread['id']}/messages", headers=owner, json={'message': 'Question'}).status_code == 429
    assert rag.answer.call_count == 9


def test_duplicate_send_is_rejected(setup):
    client, settings, store, rag = setup
    owner = headers(settings)
    thread = client.post('/conversations', headers=owner, json={'manual_id': 'exter'}).json()
    assert store.acquire(owner['X-Session-ID'], thread['id'])
    assert client.post(f"/conversations/{thread['id']}/messages", headers=owner, json={'message': 'Again'}).status_code == 409
    rag.answer.assert_not_called()


def test_combined_conversation_persists_scope_without_adding_a_fifth_manual(setup):
    client, settings, _, rag = setup
    owner = headers(settings)
    thread = client.post('/conversations', headers=owner, json={'manual_id': 'all'})
    assert thread.status_code == 201
    ident = thread.json()['id']
    assert client.post(f'/conversations/{ident}/messages', headers=owner,
                       json={'message': 'Compare maintenance across all four'}).status_code == 200
    assert rag.answer.call_args.args[1] == 'all'
    assert client.get('/conversations', headers=owner).json()[0]['manual_id'] == 'all'
    assert len(client.get('/manuals', headers=owner).json()) == 4
    assert client.get('/manuals/all/pages/0', headers=owner).status_code == 404
