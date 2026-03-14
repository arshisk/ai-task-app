import os
import json
import time
import logging
from datetime import datetime, timezone

import redis
from dotenv import load_dotenv
from bson import ObjectId

from processors.task_processor import process_task
from db.mongo_client import get_db

load_dotenv()

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger("worker")

REDIS_URL = os.getenv("REDIS_URL", "redis://localhost:6379")
QUEUE_NAME = "task-queue"


def create_redis_connection() -> redis.Redis:
    return redis.Redis.from_url(REDIS_URL, decode_responses=True)


def update_task_status(db, task_id: str, status: str, log_message: str, result: str | None = None):
    update: dict = {
        "$set": {"status": status, "updatedAt": datetime.now(timezone.utc)},
        "$push": {"logs": log_message},
    }
    if result is not None:
        update["$set"]["result"] = result
    db.tasks.update_one({"_id": ObjectId(task_id)}, update)


def process_job(db, job_data: dict):
    task_id = job_data["taskId"]
    operation = job_data["operation"]
    input_text = job_data["inputText"]

    timestamp = datetime.now(timezone.utc).isoformat()
    logger.info(f"Processing task {task_id}: {operation}")

    # Mark as running
    update_task_status(db, task_id, "running", f"Task started at {timestamp}")

    try:
        result = process_task(operation, input_text)
        completed_at = datetime.now(timezone.utc).isoformat()
        update_task_status(db, task_id, "success", f"Task completed at {completed_at}", result)
        logger.info(f"Task {task_id} completed successfully")
    except Exception as e:
        error_at = datetime.now(timezone.utc).isoformat()
        update_task_status(db, task_id, "failed", f"Task failed at {error_at}: {str(e)}")
        logger.error(f"Task {task_id} failed: {e}")


def listen_to_queue():
    db = get_db()
    backoff = 1

    while True:
        try:
            r = create_redis_connection()
            r.ping()
            logger.info("Connected to Redis, listening on queue: %s", QUEUE_NAME)
            backoff = 1  # reset on successful connection

            while True:
                # BullMQ stores jobs in a Redis list named "bull:<queue_name>:wait"
                # For simplicity, we use a raw list named "task-queue"
                result = r.blpop(QUEUE_NAME, timeout=5)
                if result is None:
                    continue

                _, raw_data = result
                try:
                    job_data = json.loads(raw_data)
                    process_job(db, job_data)
                except json.JSONDecodeError:
                    logger.error("Invalid JSON in queue message: %s", raw_data)
                except Exception as e:
                    logger.error("Error processing job: %s", e)

        except redis.ConnectionError as e:
            logger.warning(f"Redis connection failed: {e}. Retrying in {backoff}s...")
            time.sleep(backoff)
            backoff = min(backoff * 2, 30)
        except KeyboardInterrupt:
            logger.info("Worker shutting down gracefully")
            break
        except Exception as e:
            logger.error(f"Unexpected error: {e}. Retrying in {backoff}s...")
            time.sleep(backoff)
            backoff = min(backoff * 2, 30)


if __name__ == "__main__":
    logger.info("Starting worker...")
    listen_to_queue()
