import json
from types import SimpleNamespace
from unittest.mock import Mock

import httpx
import pytest

from app.rag import ModelUnavailable, Rag
from app.retrieval import reciprocal_rank_fusion


def point(ident):
    return SimpleNamespace(id=ident)


def test_rrf_rewards_agreement_ignores_duplicate_votes_and_limits_results():
    first, shared, second = point('first'), point('shared'), point('second')
    assert reciprocal_rank_fusion([[first, shared], [second, shared]], 2) == [shared, first]
    assert reciprocal_rank_fusion([[first, first, first], [shared], [shared]], 2) == [shared, first]
    assert reciprocal_rank_fusion([], 4) == []


def test_rrf_uses_rank_and_stable_ties_not_vector_scores():
    first, second = point('first'), point('second')
    first.score, second.score = 0.1, 0.99
    assert reciprocal_rank_fusion([[first, second], [second, first]], 2) == [first, second]
    # Both occur in both lists; rank, rather than frequency alone, decides.
    filler = [point(f'filler-{i}') for i in range(8)]
    assert reciprocal_rank_fusion([[first, second], [second, *filler, first]], 1) == [second]


@pytest.fixture
def rag():
    instance = Rag(SimpleNamespace(cohere_key='test', chat_model='chat', query_model='embed',
                                   dimensions=2, chunks='chunks'), Mock())
    yield instance
    instance.close()


def response(queries):
    return {'message': {'content': [{'type': 'text', 'text': json.dumps({'queries': queries})}]}}


def test_expansion_preserves_original_deduplicates_and_bounds_queries(rag):
    rag.request = Mock(return_value=response(['  ORIGINAL question ', '', None, 'x' * 1001,
                                             'Alternate  one', 'alternate one', 'Two', 'Three', 'Four']))
    assert rag.expand_queries('Original question') == ['Original question', 'Alternate one', 'Two', 'Three']
    assert rag.request.call_args.kwargs['timeout'] == 20


@pytest.mark.parametrize('result', [
    {}, {'message': {'content': [{'type': 'text', 'text': 'not JSON'}]}},
    response('not an array'), response([None, '']),
    {**response(['Alternative']), 'finish_reason': 'MAX_TOKENS'},
])
def test_invalid_generation_falls_back_to_original(rag, result):
    rag.request = Mock(return_value=result)
    assert rag.expand_queries('Original') == ['Original']


def test_generation_timeout_falls_back_and_still_retrieves(rag):
    def timeout(request):
        raise httpx.ReadTimeout('timed out')

    rag.http.close()
    rag.http = httpx.Client(base_url='https://example.test/', transport=httpx.MockTransport(
        timeout,
    ))
    rag.embed_texts = Mock(return_value=[[0.0, 1.0]])
    hit = point('evidence')
    rag.search = Mock(return_value=[hit])
    assert rag.retrieve('Original', ['exter'], 8) == [hit]
    rag.embed_texts.assert_called_once_with(['Original'])


def test_embedding_batch_is_one_request_and_preserves_query_order(rag):
    rag.request = Mock(return_value={'embeddings': {'float': [[0, 1], [1, 0]]}})
    assert rag.embed_texts(['original', 'alternate']) == [[0, 1], [1, 0]]
    rag.request.assert_called_once()
    assert rag.request.call_args.args[1]['texts'] == ['original', 'alternate']
    assert rag.request.call_args.args[1]['input_type'] == 'search_query'


@pytest.mark.parametrize('result', [
    {}, {'embeddings': {'float': [[0, 1]]}}, {'embeddings': {'float': [[0], [1]]}},
    {'embeddings': {'float': [[0, float('nan')], [1, 0]]}},
    {'embeddings': {'float': [[0, 'invalid'], [1, 0]]}},
])
def test_invalid_embedding_batches_are_rejected(rag, result):
    rag.request = Mock(return_value=result)
    with pytest.raises(ModelUnavailable):
        rag.embed_texts(['original', 'alternate'])


def test_retrieval_fuses_each_vehicle_independently_with_reserved_capacity(rag):
    from app.config import MANUALS
    rag.expand_queries = Mock(return_value=['original', 'alternate'])
    rag.embed_texts = Mock(return_value=[[0, 1], [1, 0]])

    def search(collection, vector, manual_id, limit):
        assert collection == 'chunks' and limit == 10
        # Agreement must promote the shared hit over the query-specific winner.
        return [point(f'{manual_id}-{vector[0]}'), point(f'{manual_id}-shared')]

    rag.search = Mock(side_effect=search)
    results = rag.retrieve('original', list(MANUALS), 1)
    assert [hit.id for hit in results] == [f'{manual}-shared' for manual in MANUALS]
    assert rag.search.call_count == 8
    rag.embed_texts.assert_called_once_with(['original', 'alternate'])
