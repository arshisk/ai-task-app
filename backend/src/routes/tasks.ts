import { Router } from 'express';
import { authMiddleware } from '../middleware/auth';
import { createTask, getTasks, getTaskById, deleteTask } from '../controllers/taskController';

const router = Router();

router.use(authMiddleware);

router.post('/', createTask);
router.get('/', getTasks);
router.get('/:id', getTaskById);
router.delete('/:id', deleteTask);

export default router;
