import base64
import io
import json
from types import SimpleNamespace
from unittest.mock import Mock

import pytest
from PIL import Image

from app.rag import ModelUnavailable, Rag, normalize_image


def test_image_is_resized_and_history_preview_is_bounded():
    output = io.BytesIO()
    Image.new('RGB', (1600, 1200), 'blue').save(output, format='PNG')
    query, preview = normalize_image('data:image/png;base64,' + base64.b64encode(output.getvalue()).decode())
    for uri, size in [(query, (1024, 768)), (preview, (512, 384))]:
        with Image.open(io.BytesIO(base64.b64decode(uri.split(',')[1]))) as decoded:
            assert decoded.size == size


def test_search_filters_selected_vehicle():
    rag = Rag(SimpleNamespace(cohere_key='test'), Mock())
    try:
        rag.search('chunks', [0.0], 'nexon', 8)
        call = rag.qdrant.query_points.call_args.kwargs
        assert call['query_filter'].must[0].match.value == 'Tata Nexon'
        assert call['query_filter'].must[0].key == 'metadata.car_name'
    finally:
        rag.close()


def test_answer_excludes_wrong_vehicle_and_private_reasoning():
    settings = SimpleNamespace(cohere_key='test', chunks='chunks', images='images', chat_model='chat')
    rag = Rag(settings, Mock())
    rag.embed = Mock(return_value=[0.0])
    rag.search = Mock(return_value=[SimpleNamespace(payload={
        'page_content': 'A passage', 'metadata': {'car_name': car, 'page_number': 42},
    }) for car in ['Hyundai Exter', 'Tata Punch']])
    rag.request = Mock(return_value={'message': {'content': [
        {'type': 'thinking', 'thinking': 'private reasoning'}, {'type': 'text', 'text': 'Answer [1]'},
    ]}})
    try:
        answer = rag.answer('Question', 'exter', None, [])
        assert answer['content'] == 'Answer [1]'
        assert len(answer['sources']) == 1
        contexts = json.loads(rag.request.call_args.args[1]['messages'][-1]['content'])['manual_passages']
        assert len(contexts) == 1
        rag.request.return_value = {'message': {'content': [{'type': 'thinking', 'thinking': 'hidden'}]}}
        with pytest.raises(ModelUnavailable):
            rag.answer('Question', 'exter', None, [])
    finally:
        rag.close()
