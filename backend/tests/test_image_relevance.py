import json
from types import SimpleNamespace
from unittest.mock import Mock

import pytest

from app.rag import ModelUnavailable, Rag


def response(value):
    return {'message': {'content': [{'type': 'text', 'text': json.dumps(value)}]}}


@pytest.fixture
def rag():
    instance = Rag(SimpleNamespace(cohere_key='test', chunks='chunks', images='images',
                                   chat_model='chat'), Mock())
    yield instance
    instance.close()


def candidate(ident, page=32, manual='verna', car='Hyundai Verna', source=7):
    return {'id': ident, 'page': page, 'manual_id': manual, 'car': car, 'source': source}


def description(c, text):
    return SimpleNamespace(payload={'page_content': text, 'metadata': {
        'chunk_type': 'Image', 'image_ids': [c['id']], 'page_number': c['page'], 'car_name': c['car'],
    }})


def setup_images(rag, candidates, texts):
    rag.qdrant.scroll.return_value = ([description(c, text) for c, text in zip(candidates, texts)], None)


@pytest.mark.parametrize(('question', 'resolved'), [
    ('Where can I find the VIN?', 'Where can I find the VIN?'),
    ('How do I activate it?', 'How do I activate the Hyundai Verna child-protector rear door lock?'),
])
def test_topic_changes_and_genuine_followups_keep_current_question_separate(rag, question, resolved):
    rag.request = Mock(return_value=response({'question': resolved}))
    history = [{'role': 'user', 'content': 'Explain the child lock'},
               {'role': 'assistant', 'content': 'The rear doors have a child-protector lock.'}]
    assert rag.resolve_question(question, 'verna', history) == resolved
    request = json.loads(rag.request.call_args.args[1]['messages'][-1]['content'])
    assert request['current_question'] == question
    assert request['recent_messages'] == history


def test_first_standalone_question_does_not_need_a_rewrite(rag):
    rag.request = Mock()
    assert rag.resolve_question('Where is the VIN?', 'verna', []) == 'Where is the VIN?'
    rag.request.assert_not_called()


@pytest.mark.parametrize('result', [
    {}, response({'question': ''}), response({'question': ['VIN']}), response({'question': 'x' * 4001}),
    response([]), {**response({'question': 'Previous topic'}), 'finish_reason': 'MAX_TOKENS'},
])
def test_bad_rewrite_falls_back_to_latest_question_only(rag, result):
    rag.request = Mock(return_value=result)
    assert rag.resolve_question('VIN?', 'verna', [{'role': 'user', 'content': 'Child locks?'}]) == 'VIN?'


def test_rewrite_timeout_never_concatenates_history(rag):
    rag.request = Mock(side_effect=ModelUnavailable('timeout'))
    assert rag.resolve_question('VIN?', 'verna', [{'role': 'user', 'content': 'Locks?'}]) == 'VIN?'


def test_uploaded_image_can_resolve_an_image_only_question(rag):
    rag.request = Mock(return_value=response({'question': 'Explain the depicted child-protector lock'}))
    assert rag.resolve_question('', 'verna', [], 'Rear door lock') == 'Explain the depicted child-protector lock'
    request = json.loads(rag.request.call_args.args[1]['messages'][-1]['content'])
    assert request['uploaded_image_match_description'] == 'Rear door lock'


def test_image_selection_uses_individual_descriptions_and_can_skip_first_two_hits(rag):
    candidates = [candidate('door', 149, source=1), candidate('key', 133, source=2), candidate('vin')]
    setup_images(rag, candidates, ['Child lock location', 'Key fob buttons', 'VIN label under driver seat'])
    rag.request = Mock(return_value=response({'selected': [2]}))
    images = rag.select_images('Where is the VIN?', 'Under the seat [7].', candidates, False)
    assert [im['id'] for im in images] == ['vin']
    assert images[0]['page'] == 32
    assert 'source' not in images[0]
    request = json.loads(rag.request.call_args.args[1]['messages'][-1]['content'])
    assert request['question'] == 'Where is the VIN?'
    assert request['candidates'][2]['description'] == 'VIN label under driver seat'
    assert request['candidates'][2]['source'] == 7
    assert rag.qdrant.scroll.call_args.kwargs['with_vectors'] is False


def test_uncited_or_irrelevant_images_do_not_fill_a_quota(rag):
    c = candidate('logo')
    setup_images(rag, [c], ['Manufacturer logo'])
    rag.request = Mock(return_value=response({'selected': []}))
    assert rag.select_images('Where is the VIN?', 'See [7].', [c], False) == []


@pytest.mark.parametrize('record', [
    description(candidate('vin', manual='punch', car='Tata Punch'), 'VIN label'),
    description(candidate('vin', page=99), 'VIN label'),
    SimpleNamespace(payload={'page_content': 'A VIN passage', 'metadata': {
        'chunk_type': 'Text', 'image_ids': ['vin'], 'car_name': 'Hyundai Verna', 'page_number': 32}}),
])
def test_missing_or_mismatched_image_description_is_not_used(rag, record):
    rag.qdrant.scroll.return_value = ([record], None)
    rag.request = Mock()
    assert rag.select_images('VIN?', 'See [7]', [candidate('vin')], False) == []
    rag.request.assert_not_called()


@pytest.mark.parametrize('result', [
    {}, response({'selected': '0'}), response({'selected': [True, -1, 100, '0', None]}),
    {**response({'selected': [0]}), 'finish_reason': 'MAX_TOKENS'},
])
def test_malformed_image_selection_cannot_return_unvalidated_ids(rag, result):
    c = candidate('vin')
    setup_images(rag, [c], ['VIN location'])
    rag.request = Mock(return_value=result)
    assert rag.select_images('VIN?', 'See [7]', [c], False) == []


def test_optional_image_failure_preserves_answer_without_pictures(rag):
    c = candidate('vin')
    setup_images(rag, [c], ['VIN location'])
    rag.request = Mock(side_effect=ModelUnavailable('timeout'))
    assert rag.select_images('VIN?', 'See [7]', [c], False) == []


def test_json_decisions_ignore_private_reasoning_blocks(rag):
    result = response({'selected': [0]})
    result['message']['content'].insert(0, {'type': 'thinking', 'thinking': 'Private reasoning'})
    assert rag.json_result(result) == {'selected': [0]}


def test_optional_description_lookup_failure_returns_no_images(rag):
    from qdrant_client.http.exceptions import ResponseHandlingException
    rag.qdrant.scroll.side_effect = ResponseHandlingException(TimeoutError('timeout'))
    rag.request = Mock()
    assert rag.select_images('VIN?', 'See [7]', [candidate('vin')], False) == []
    rag.request.assert_not_called()


def test_image_selection_caps_and_deduplicates_per_vehicle(rag):
    candidates = [candidate(str(i)) for i in range(3)] + [candidate('punch', manual='punch', car='Tata Punch')]
    setup_images(rag, candidates, ['VIN location'] * 4)
    rag.request = Mock(return_value=response({'selected': [2, 2, 1, 0, 3]}))
    assert [im['id'] for im in rag.select_images('Compare VINs', 'Answer', candidates, True)] == ['2', 'punch']
    assert [im['id'] for im in rag.select_images('VIN?', 'Answer', candidates[:3], False)] == ['2', '1']


def test_child_lock_then_vin_keeps_retrieval_and_image_selection_on_new_topic(rag):
    lock, key, vin = candidate('lock', 149, source=1), candidate('key', 133, source=2), candidate('vin', source=3)
    # Even if RRF includes old-topic evidence first, images must be selected separately.
    rag.retrieve = Mock(return_value=[description(c, text) for c, text in zip(
        [lock, key, vin], ['Child lock', 'Key fob', 'VIN location'])])
    setup_images(rag, [lock, key, vin], ['Child lock', 'Key fob', 'VIN label location'])
    rag.request = Mock(side_effect=[response({'question': 'Where can I find the VIN?'}),
                                    {'message': {'content': [{'type': 'text', 'text': 'VIN location [3].'}]}},
                                    response({'selected': [2]})])
    history = [{'role': 'user', 'content': 'How do I engage the child lock?'},
               {'role': 'assistant', 'content': 'Use the rear door child lock [1].'}]
    answer = rag.answer('Where can I find the VIN?', 'verna', None, history)
    rag.retrieve.assert_called_once_with('Hyundai Verna: Where can I find the VIN?', ['verna'], 8)
    assert [im['id'] for im in answer['images']] == ['vin']
    assert answer['content'] == 'VIN location [3].'
    assert answer['sources'][2]['page'] == 32
