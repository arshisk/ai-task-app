export interface User {
  id: string;
  name: string;
  email: string;
}

export interface AuthResponse {
  accessToken: string;
  user: User;
}

export type TaskOperation = 'uppercase' | 'lowercase' | 'reverse' | 'word_count';
export type TaskStatus = 'pending' | 'running' | 'success' | 'failed';

export interface Task {
  _id: string;
  userId: string;
  title: string;
  inputText: string;
  operation: TaskOperation;
  status: TaskStatus;
  result?: string;
  logs: string[];
  createdAt: string;
  updatedAt: string;
}

export interface CreateTaskPayload {
  title: string;
  inputText: string;
  operation: TaskOperation;
}

export interface ApiError {
  error: string;
  details?: unknown;
}
