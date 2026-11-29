from datetime import datetime, timedelta, timezone
from uuid import uuid4

from pymongo import ASCENDING, ReturnDocument


def now():
    return datetime.now(timezone.utc)


class Store:
    """Keep the new app's conversations separate from the legacy collection."""
    def __init__(self, database):
        self.threads = database.manual_conversations_v2
        self.messages = database.manual_messages_v2
        self.limits = database.manual_rate_limits_v2
        self.images = database.images_v1

    def initialize(self):
        self.threads.create_index([('owner', ASCENDING), ('updated_at', ASCENDING)])
        self.messages.create_index([('conversation_id', ASCENDING), ('created_at', ASCENDING)])
        self.limits.create_index('expires_at', expireAfterSeconds=0)

    @staticmethod
    def public(document):
        return {k: v for k, v in document.items() if k not in ('_id', 'owner', 'busy_until')}

    def list(self, owner):
        return [self.public(d) for d in self.threads.find({'owner': owner}).sort('updated_at', -1).limit(100)]

    def create(self, owner, manual_id):
        ident = str(uuid4())
        document = {'_id': ident, 'id': ident, 'owner': owner, 'manual_id': manual_id,
                    'title': 'New conversation', 'updated_at': now()}
        self.threads.insert_one(document)
        return self.public(document)

    def get(self, owner, ident):
        return self.threads.find_one({'_id': ident, 'owner': owner})

    def history(self, ident):
        # Return the newest 100 in chronological order, with a bounded prompt.
        records = list(self.messages.find({'conversation_id': ident}).sort('created_at', -1).limit(100))
        return [self.public(d) for d in reversed(records)]

    def acquire(self, owner, ident):
        return self.threads.find_one_and_update(
            {'_id': ident, 'owner': owner, '$or': [{'busy_until': {'$exists': False}}, {'busy_until': {'$lt': now()}}]},
            {'$set': {'busy_until': now() + timedelta(minutes=5)}},
        ) is not None

    def release(self, owner, ident):
        self.threads.update_one({'_id': ident, 'owner': owner}, {'$unset': {'busy_until': ''}})

    def rate_allowed(self, owner):
        minute = int(now().timestamp()) // 60
        record = self.limits.find_one_and_update(
            {'_id': f'{owner}:{minute}'},
            {'$inc': {'count': 1}, '$setOnInsert': {'expires_at': now() + timedelta(minutes=2)}},
            upsert=True, return_document=ReturnDocument.AFTER,
        )
        return record['count'] <= 10

    def save_turn(self, ident, question, attachment, answer):
        user = {'id': str(uuid4()), 'conversation_id': ident, 'role': 'user', 'content': question,
                'attachment': attachment, 'sources': [], 'images': [], 'created_at': now()}
        assistant = {'id': str(uuid4()), 'conversation_id': ident, 'role': 'assistant',
                     **answer, 'created_at': now()}
        # One document holds both messages so a failed write cannot leave half a turn.
        turn = {'_id': str(uuid4()), 'conversation_id': ident, 'created_at': now(), 'turn': [user, assistant]}
        self.messages.insert_one(turn)
        self.threads.update_one({'_id': ident, 'title': 'New conversation'}, {'$set': {'title': (question or 'Image question')[:65]}})
        self.threads.update_one({'_id': ident}, {'$set': {'updated_at': now()}})
        return [user, assistant]

    def flattened_history(self, ident):
        return [message for record in self.history(ident) for message in record['turn']]

    def delete(self, owner, ident):
        result = self.threads.delete_one({'_id': ident, 'owner': owner,
                                          '$or': [{'busy_until': {'$exists': False}}, {'busy_until': {'$lt': now()}}]})
        if result.deleted_count:
            self.messages.delete_many({'conversation_id': ident})
        return bool(result.deleted_count)
