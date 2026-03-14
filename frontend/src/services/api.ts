import axios from 'axios';
import type { AuthResponse, Task, CreateTaskPayload, User } from '@/types';

const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';

let accessToken: string | null = null;
let currentUser: User | null = null;

export const setAccessToken = (token: string | null): void => { accessToken = token; };
export const getAccessToken = (): string | null => accessToken;
export const setCurrentUser = (user: User | null): void => { currentUser = user; };
export const getCurrentUser = (): User | null => currentUser;

const api = axios.create({
  baseURL: API_BASE_URL,
  withCredentials: true,
  headers: { 'Content-Type': 'application/json' },
});

// Attach JWT token via interceptor
api.interceptors.request.use((config) => {
  if (accessToken) {
    config.headers.Authorization = `Bearer ${accessToken}`;
  }
  return config;
});

// Handle 401 globally — attempt refresh, then redirect
api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest = error.config;

    if (error.response?.status === 401 && !originalRequest._retry) {
      originalRequest._retry = true;

      try {
        const { data } = await axios.post<AuthResponse>(
          `${API_BASE_URL}/api/auth/refresh`,
          {},
          { withCredentials: true }
        );
        setAccessToken(data.accessToken);
        setCurrentUser(data.user);
        originalRequest.headers.Authorization = `Bearer ${data.accessToken}`;
        return api(originalRequest);
      } catch {
        setAccessToken(null);
        if (typeof window !== 'undefined') {
          window.location.href = '/';
        }
      }
    }

    return Promise.reject(error);
  }
);

// Auth API
export const registerUser = async (name: string, email: string, password: string): Promise<AuthResponse> => {
  const { data } = await api.post<AuthResponse>('/api/auth/register', { name, email, password });
  return data;
};

export const loginUser = async (email: string, password: string): Promise<AuthResponse> => {
  const { data } = await api.post<AuthResponse>('/api/auth/login', { email, password });
  return data;
};

export const refreshAuth = async (): Promise<AuthResponse> => {
  const { data } = await api.post<AuthResponse>('/api/auth/refresh');
  return data;
};

// Tasks API
export const createTask = async (payload: CreateTaskPayload): Promise<{ task: Task }> => {
  const { data } = await api.post<{ task: Task }>('/api/tasks', payload);
  return data;
};

export const getTasks = async (status?: string): Promise<{ tasks: Task[] }> => {
  const params = status ? { status } : {};
  const { data } = await api.get<{ tasks: Task[] }>('/api/tasks', { params });
  return data;
};

export const getTaskById = async (id: string): Promise<{ task: Task }> => {
  const { data } = await api.get<{ task: Task }>(`/api/tasks/${encodeURIComponent(id)}`);
  return data;
};

export const deleteTask = async (id: string): Promise<void> => {
  await api.delete(`/api/tasks/${encodeURIComponent(id)}`);
};

export default api;
