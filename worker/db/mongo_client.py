import os
import logging
from pymongo import MongoClient

logger = logging.getLogger(__name__)

MONGO_URI = os.getenv("MONGO_URI", "mongodb://localhost:27017/ai-task-platform")

_client = None


def get_client() -> MongoClient:
    global _client
    if _client is None:
        _client = MongoClient(MONGO_URI, maxPoolSize=50)
        logger.info("MongoDB client connected")
    return _client


def get_db():
    client = get_client()
    db_name = MONGO_URI.rsplit("/", 1)[-1].split("?")[0]
    return client[db_name]
