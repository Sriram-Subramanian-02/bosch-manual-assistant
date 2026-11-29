import os
from pathlib import Path

from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parents[1]
load_dotenv(ROOT / '.env')


class Settings:
    def __init__(self):
        self.cohere_key = os.getenv('COHERE_API_KEY', '')
        self.qdrant_url = os.getenv('QDRANT_URL', '')
        self.qdrant_key = os.getenv('QDRANT_API_KEY', '')
        self.mongo_url = os.getenv('MONGO_DB_URL', '')
        self.proxy_key = os.getenv('API_PROXY_KEY', '')
        self.query_model = os.getenv('EMBED_QUERY_MODEL', 'embed-v5.0-fast')
        self.chat_model = os.getenv('COHERE_CHAT_MODEL', 'command-a-plus-05-2026')
        self.dimensions = 2048
        self.chunks = os.getenv('QDRANT_COLLECTION_NAME', 'owners_manual_chunks')
        self.images = os.getenv('QDRANT_IMAGE_COLLECTION_NAME', 'owners_manual_images')
        self.manual_dir = ROOT / 'manuals'

    def validate(self):
        if not all([self.cohere_key, self.qdrant_url, self.mongo_url, self.proxy_key]):
            raise RuntimeError('Configure backend environment variables before starting the API')
        if len(self.proxy_key) < 32:
            raise RuntimeError('API_PROXY_KEY must contain at least 32 characters')


MANUALS = {
    'exter': {'name': 'Hyundai Exter', 'brand': 'Hyundai', 'category': 'Compact SUV', 'file': 'hyundai_exter.pdf'},
    'verna': {'name': 'Hyundai Verna', 'brand': 'Hyundai', 'category': 'Sedan', 'file': 'Next_Gen_Verna.pdf'},
    'nexon': {'name': 'Tata Nexon', 'brand': 'Tata', 'category': 'Compact SUV', 'file': 'nexon-owner-manual-2022.pdf'},
    'punch': {'name': 'Tata Punch', 'brand': 'Tata', 'category': 'Micro SUV', 'file': 'punch-bsvi-09-09-21.pdf'},
}
