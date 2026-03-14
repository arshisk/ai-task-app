import IORedis from 'ioredis';
import { logger } from '../utils/logger';

const REDIS_URL = process.env.REDIS_URL || 'redis://localhost:6379';
const QUEUE_NAME = 'task-queue';

const connection = new IORedis(REDIS_URL, {
  maxRetriesPerRequest: null,
  retryStrategy(times: number) {
    const delay = Math.min(times * 200, 5000);
    logger.warn(`Redis reconnecting... attempt ${times}, delay ${delay}ms`);
    return delay;
  },
});

connection.on('error', (err) => {
  logger.error({ err }, 'Redis connection error');
});

connection.on('connect', () => {
  logger.info('Redis connected');
});

export const enqueueTask = async (taskId: string, operation: string, inputText: string): Promise<void> => {
  try {
    const payload = JSON.stringify({ taskId, operation, inputText });
    await connection.rpush(QUEUE_NAME, payload);
    logger.info({ taskId }, 'Task enqueued');
  } catch (error) {
    logger.error({ error, taskId }, 'Failed to enqueue task');
    throw error;
  }
};

export { connection as redisConnection };
