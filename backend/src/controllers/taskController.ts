import { Request, Response } from 'express';
import { z } from 'zod';
import Task from '../models/Task';
import { enqueueTask } from '../services/queue';
import { logger } from '../utils/logger';

const createTaskSchema = z.object({
  title: z.string().min(1).max(200),
  inputText: z.string().min(1).max(10000),
  operation: z.enum(['uppercase', 'lowercase', 'reverse', 'word_count']),
});

export const createTask = async (req: Request, res: Response): Promise<void> => {
  try {
    const parsed = createTaskSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Validation failed', details: parsed.error.flatten() });
      return;
    }

    const { title, inputText, operation } = parsed.data;
    const userId = req.user!.userId;

    const task = await Task.create({
      userId,
      title,
      inputText,
      operation,
      status: 'pending',
      logs: [`Task created at ${new Date().toISOString()}`],
    });

    try {
      await enqueueTask(task._id.toString(), operation, inputText);
    } catch (queueError) {
      logger.error({ queueError, taskId: task._id }, 'Failed to enqueue task, Redis may be down');
      res.status(503).json({ error: 'Task created but queue is unavailable. It will be processed when the queue recovers.' });
      return;
    }

    res.status(201).json({ task });
  } catch (error) {
    logger.error({ error }, 'Error creating task');
    res.status(500).json({ error: 'Internal server error' });
  }
};

export const getTasks = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = req.user!.userId;
    const { status } = req.query;

    const filter: Record<string, unknown> = { userId };
    if (status && ['pending', 'running', 'success', 'failed'].includes(status as string)) {
      filter.status = status;
    }

    const tasks = await Task.find(filter)
      .sort({ createdAt: -1 })
      .lean();

    res.status(200).json({ tasks });
  } catch (error) {
    logger.error({ error }, 'Error fetching tasks');
    res.status(500).json({ error: 'Internal server error' });
  }
};

export const getTaskById = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = req.user!.userId;
    const { id } = req.params;

    const task = await Task.findOne({ _id: id, userId }).lean();
    if (!task) {
      res.status(404).json({ error: 'Task not found' });
      return;
    }

    res.status(200).json({ task });
  } catch (error) {
    logger.error({ error }, 'Error fetching task');
    res.status(500).json({ error: 'Internal server error' });
  }
};

export const deleteTask = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = req.user!.userId;
    const { id } = req.params;

    const task = await Task.findOneAndDelete({ _id: id, userId });
    if (!task) {
      res.status(404).json({ error: 'Task not found' });
      return;
    }

    res.status(200).json({ message: 'Task deleted' });
  } catch (error) {
    logger.error({ error }, 'Error deleting task');
    res.status(500).json({ error: 'Internal server error' });
  }
};
