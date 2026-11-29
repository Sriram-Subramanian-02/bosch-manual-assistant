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
    rag.original_page = Mock(return_value='Original table with tyre-size labels')
    rag.embed = Mock(return_value=[0.0])
    rag.expand_queries = Mock(side_effect=lambda question: [question])
    rag.embed_texts = Mock(return_value=[[0.0]])
    rag.search = Mock(return_value=[SimpleNamespace(payload={
        'page_content': 'A passage', 'metadata': {'car_name': car, 'page_number': 42},
    }, id=car) for car in ['Hyundai Exter', 'Tata Punch']])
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


def test_all_vehicles_balances_retrieval_and_keeps_same_page_sources_distinct():
    from app.config import MANUALS
    settings = SimpleNamespace(cohere_key='test', chunks='chunks', images='images', chat_model='chat')
    rag = Rag(settings, Mock())
    rag.original_page = Mock(return_value='Original table with tyre-size labels')
    rag.embed = Mock(return_value=[0.0])
    rag.expand_queries = Mock(side_effect=lambda question: [question])
    rag.embed_texts = Mock(return_value=[[0.0]])
    rag.select_images = Mock(side_effect=lambda question, answer, candidates, combined: [
        {k: c[k] for k in ('id', 'manual_id', 'car', 'page')} for c in candidates
    ])

    def search(collection, vector, manual_id, limit):
        return [SimpleNamespace(id=manual_id, score=0.8, payload={
            'page_content': f'{manual_id} evidence',
            'metadata': {'car_name': MANUALS[manual_id]['name'], 'page_number': 26,
                         'image_ids': [f'{manual_id}.png']},
        })]
    rag.search = Mock(side_effect=search)
    rag.request = Mock(return_value={'message': {'content': [{'type': 'text', 'text': 'Comparison'}]}})
    try:
        result = rag.answer('Compare all four', 'all', 'data:image/png;base64,test', [])
        assert rag.embed.call_count == 1
        rag.embed_texts.assert_called_once()
        calls = [call.args for call in rag.search.call_args_list]
        assert {(c[0], c[2], c[3]) for c in calls} == {
            (collection, ident, limit) for ident in MANUALS for collection, limit in [('chunks', 10), ('images', 1)]
        }
        assert len(result['sources']) == 4
        assert {s['manual_id'] for s in result['sources']} == set(MANUALS)
        assert {s['id'] for s in result['sources']} == {1, 2, 3, 4}
        assert all(s['page'] == 26 for s in result['sources'])
        assert {i['manual_id'] for i in result['images']} == set(MANUALS)
        request = rag.request.call_args.args[1]
        evidence = json.loads(request['messages'][-1]['content'])
        contexts = evidence['manual_passages']
        assert len(evidence['original_pdf_pages']) == 4
        assert {p['vehicle'] for p in evidence['original_pdf_pages']} == {m['name'] for m in MANUALS.values()}
        assert {c['vehicle'] for c in contexts} == {m['name'] for m in MANUALS.values()}
        for context in contexts:
            source = next(s for s in result['sources'] if s['id'] == context['source'])
            assert source['car'] == context['vehicle']
        assert 'Never apply one vehicle' in request['messages'][0]['content']
    finally:
        rag.close()


def test_all_vehicles_handles_missing_evidence_without_inventing_sources():
    settings = SimpleNamespace(cohere_key='test', chunks='chunks', images='images', chat_model='chat')
    rag = Rag(settings, Mock())
    rag.original_page = Mock(return_value='Original table with tyre-size labels')
    rag.embed = Mock(return_value=[0.0])
    rag.expand_queries = Mock(side_effect=lambda question: [question])
    rag.embed_texts = Mock(return_value=[[0.0]])
    rag.search = Mock(return_value=[])
    rag.request = Mock()
    try:
        result = rag.answer('Compare all four', 'all', None, [])
        assert result['sources'] == []
        assert 'could not find' in result['content']
        rag.request.assert_not_called()
    finally:
        rag.close()


def test_truncated_answer_is_not_returned_as_a_complete_comparison():
    rag = Rag(SimpleNamespace(cohere_key='test', chunks='chunks', images='images', chat_model='chat'), Mock())
    rag.original_page = Mock(return_value='')
    rag.embed = Mock(return_value=[0.0])
    rag.expand_queries = Mock(side_effect=lambda question: [question])
    rag.embed_texts = Mock(return_value=[[0.0]])
    rag.search = Mock(return_value=[SimpleNamespace(id='point', payload={
        'page_content': 'Some evidence', 'metadata': {'car_name': 'Hyundai Exter', 'page_number': 1},
    })])
    rag.request = Mock(return_value={'finish_reason': 'MAX_TOKENS', 'message': {
        'content': [{'type': 'text', 'text': 'An incomplete table | Front |'}],
    }})
    try:
        with pytest.raises(ModelUnavailable, match='did not finish'):
            rag.answer('Compare all four', 'all', None, [])
    finally:
        rag.close()


def test_original_page_preserves_table_labels(tmp_path):
    import pymupdf
    with pymupdf.open() as document:
        page = document.new_page()
        page.insert_text((72, 72), 'Tyre size: example-size; Pressure: example-value')
        document.save(tmp_path / 'hyundai_exter.pdf')
    rag = Rag(SimpleNamespace(cohere_key='test', manual_dir=tmp_path), Mock())
    try:
        assert 'Tyre size: example-size' in rag.original_page('exter', 0)
        assert rag.original_page('exter', 99) == ''
        assert rag.original_page('punch', 0) == ''
    finally:
        rag.close()
