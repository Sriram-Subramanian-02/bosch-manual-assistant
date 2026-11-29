"""Create only the filter indexes required by this app; never rebuild vectors."""
from qdrant_client import QdrantClient, models
from .config import Settings


def main():
    settings = Settings()
    settings.validate()
    client = QdrantClient(url=settings.qdrant_url, api_key=settings.qdrant_key, timeout=60)
    try:
        for collection in (settings.chunks, settings.images):
            info = client.get_collection(collection)
            if info.config.params.vectors.size != settings.dimensions:
                raise RuntimeError(f'{collection}: incompatible embedding dimensions')
            if 'metadata.car_name' not in info.payload_schema:
                client.create_payload_index(collection, 'metadata.car_name', models.PayloadSchemaType.KEYWORD, wait=True)
            print(f'{collection}: vehicle filter ready')
    finally:
        client.close()


if __name__ == '__main__':
    main()
