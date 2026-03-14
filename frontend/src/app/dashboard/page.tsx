'use client';

import { useState, useEffect, useCallback, FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import {
  getTasks,
  createTask,
  getTaskById,
  deleteTask,
  refreshAuth,
  setAccessToken,
  getAccessToken,
  getCurrentUser,
  setCurrentUser,
} from '@/services/api';
import type { Task, TaskOperation, User } from '@/types';

/* ----- SVG Icons --------------------------------------------------- */
const IconTasks = () => (
  <svg className="nav-item-icon" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
    <path strokeLinecap="round" strokeLinejoin="round"
      d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" />
  </svg>
);
const IconRefresh = () => (
  <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.2}>
    <path strokeLinecap="round" strokeLinejoin="round"
      d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
  </svg>
);
const IconChevronDown = () => (
  <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.2}>
    <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
  </svg>
);
const IconChevronUp = () => (
  <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.2}>
    <path strokeLinecap="round" strokeLinejoin="round" d="M5 15l7-7 7 7" />
  </svg>
);
const IconLogout = () => (
  <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
    <path strokeLinecap="round" strokeLinejoin="round"
      d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" />
  </svg>
);

/* ----- Helpers ----------------------------------------------------- */
const OPERATION_LABELS: Record<TaskOperation, string> = {
  uppercase:  '[^] uppercase',
  lowercase:  '[v] lowercase',
  reverse:    '<-> reverse',
  word_count: '# word_count',
};

export default function DashboardPage() {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [expandedTask, setExpandedTask] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [error, setError] = useState('');

  /* form state */
  const [title, setTitle] = useState('');
  const [inputText, setInputText] = useState('');
  const [operation, setOperation] = useState<TaskOperation>('uppercase');
  const [creating, setCreating] = useState(false);

  /* ----- Fetch tasks ----------------------------------------------- */
  const fetchTasks = useCallback(async () => {
    try {
      const data = await getTasks();
      setTasks(data.tasks);
    } catch { /* handled by 401 interceptor */ }
  }, []);

  /* ----- Init: refresh token if needed ----------------------------- */
  useEffect(() => {
    const init = async () => {
      let resolved = getCurrentUser();
      if (!getAccessToken()) {
        try {
          const data = await refreshAuth();
          setAccessToken(data.accessToken);
          setCurrentUser(data.user);
          resolved = data.user;
        } catch {
          router.push('/');
          return;
        }
      }
      setUser(resolved);
      await fetchTasks();
    };
    init();
  }, [fetchTasks, router]);

  /* ----- Poll pending/running every 3 s ---------------------------- */
  useEffect(() => {
    const hasPending = tasks.some(t => t.status === 'pending' || t.status === 'running');
    if (!hasPending) return;

    const id = setInterval(async () => {
      const updated = await Promise.all(
        tasks.map(async (task) => {
          if (task.status !== 'pending' && task.status !== 'running') return task;
          try { const { task: t } = await getTaskById(task._id); return t; }
          catch { return task; }
        })
      );
      setTasks(updated);
    }, 3000);

    return () => clearInterval(id);
  }, [tasks]);

  /* ----- Create task ----------------------------------------------- */
  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setCreating(true);
    try {
      await createTask({ title, inputText, operation });
      setTitle(''); setInputText(''); setOperation('uppercase');
      setShowForm(false);
      await fetchTasks();
    } catch {
      setError('Failed to create task. The queue may be temporarily unavailable.');
    } finally {
      setCreating(false);
    }
  };

  /* ----- Delete task ----------------------------------------------- */
  const handleDelete = async (id: string) => {
    try {
      await deleteTask(id);
      setTasks(prev => prev.filter(t => t._id !== id));
    } catch {
      setError('Failed to delete task.');
    }
  };

  const handleLogout = () => {
    setAccessToken(null);
    setCurrentUser(null);
    router.push('/');
  };

  /* ----- Stats ----------------------------------------------------- */
  const stats = {
    total:   tasks.length,
    active:  tasks.filter(t => t.status === 'pending' || t.status === 'running').length,
    success: tasks.filter(t => t.status === 'success').length,
    failed:  tasks.filter(t => t.status === 'failed').length,
  };

  const initial = user?.name?.charAt(0).toUpperCase() ?? 'U';

  /* ----- Render ---------------------------------------------------- */
  return (
    <div className="dash-layout">

      {/* --- Sidebar ------------------------------------------------ */}
      <aside className="sidebar">
        <div className="sidebar-logo">
          <div className="sidebar-logo-icon">⚡</div>
          <div className="sidebar-logo-text">
            AI Tasks
            <span>Processing Platform</span>
          </div>
        </div>

        <p className="sidebar-section-label">Menu</p>
        <nav className="sidebar-nav">
          <button className="nav-item active">
            <IconTasks />
            Tasks
          </button>
        </nav>

        <div className="sidebar-footer">
          <div className="sidebar-user">
            <div className="sidebar-avatar">{initial}</div>
            <div className="sidebar-user-info">
              <div className="sidebar-uname">{user?.name || 'User'}</div>
              <div className="sidebar-uemail">{user?.email || ''}</div>
            </div>
          </div>
        </div>
      </aside>

      {/* --- Main ---------------------------------------------------- */}
      <main className="dash-main">

        {/* Header */}
        <header className="dash-header">
          <div>
            <div className="dash-page-title">Task Dashboard</div>
            <div className="dash-page-sub">Manage and monitor your processing tasks</div>
          </div>
          <div className="dash-header-actions">
            <button className="btn-primary" onClick={() => setShowForm(v => !v)}>
              + New Task
            </button>
            <button className="btn-ghost" onClick={handleLogout}>
              <IconLogout /> Logout
            </button>
          </div>
        </header>

        {/* Content */}
        <div className="dash-content">

          {/* --- Stats grid ------------------------------------------ */}
          <div className="stats-grid">
            <div className="stat-card">
              <div className="stat-icon-wrap si-purple">📋</div>
              <div>
                <div className="stat-num">{stats.total}</div>
                <div className="stat-lbl">Total Tasks</div>
              </div>
            </div>
            <div className="stat-card">
              <div className="stat-icon-wrap si-yellow">⏳</div>
              <div>
                <div className="stat-num">{stats.active}</div>
                <div className="stat-lbl">In Progress</div>
              </div>
            </div>
            <div className="stat-card">
              <div className="stat-icon-wrap si-green">✅</div>
              <div>
                <div className="stat-num">{stats.success}</div>
                <div className="stat-lbl">Completed</div>
              </div>
            </div>
            <div className="stat-card">
              <div className="stat-icon-wrap si-red">❌</div>
              <div>
                <div className="stat-num">{stats.failed}</div>
                <div className="stat-lbl">Failed</div>
              </div>
            </div>
          </div>

          {/* --- Create task panel ----------------------------------- */}
          {showForm && (
            <div className="card">
              <div className="card-header">
                <div>
                  <div className="card-title">New Task</div>
                  <div className="card-subtitle">Configure a text-processing task to run</div>
                </div>
                <button className="btn-icon" onClick={() => setShowForm(false)} aria-label="Close">✕</button>
              </div>
              <div className="card-body">
                <form onSubmit={handleCreate}>
                  <div className="form-grid">
                    <div className="form-field">
                      <label className="form-label" htmlFor="t-title">Task Title</label>
                      <input
                        id="t-title"
                        className="form-input"
                        type="text"
                        value={title}
                        onChange={e => setTitle(e.target.value)}
                        required
                        placeholder="e.g. Uppercase converter"
                      />
                    </div>
                    <div className="form-field">
                      <label className="form-label" htmlFor="t-op">Operation</label>
                      <select
                        id="t-op"
                        className="form-select"
                        value={operation}
                        onChange={e => setOperation(e.target.value as TaskOperation)}
                      >
                        <option value="uppercase">[^] Uppercase</option>
                        <option value="lowercase">[v] Lowercase</option>
                        <option value="reverse">&lt;-&gt; Reverse</option>
                        <option value="word_count"># Word Count</option>
                      </select>
                    </div>
                    <div className="form-field full">
                      <label className="form-label" htmlFor="t-text">Input Text</label>
                      <textarea
                        id="t-text"
                        className="form-textarea"
                        value={inputText}
                        onChange={e => setInputText(e.target.value)}
                        required
                        placeholder="Enter the text you want to process..."
                        rows={3}
                      />
                    </div>
                  </div>
                  <div className="form-actions">
                    <button type="button" className="btn-ghost" onClick={() => setShowForm(false)}>
                      Cancel
                    </button>
                    <button type="submit" className="btn-primary" disabled={creating}>
                      {creating ? 'Submitting...' : '⚡ Run Task'}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}

          {/* --- Task list ------------------------------------------- */}
          <div className="card">
            <div className="card-header">
              <div>
                <div className="card-title">Tasks</div>
                <div className="card-subtitle">
                  {tasks.length} task{tasks.length !== 1 ? 's' : ''}
                  {stats.active > 0 && ` · ${stats.active} running`}
                </div>
              </div>
              <button className="btn-ghost" onClick={fetchTasks}>
                <IconRefresh /> Refresh
              </button>
            </div>

            {tasks.length === 0 ? (
              <div className="task-empty">
                <span className="task-empty-icon">📭</span>
                <p>No tasks yet. Click <strong>+ New Task</strong> to get started.</p>
              </div>
            ) : (
              <div>
                {tasks.map(task => (
                  <div key={task._id}>
                    <div className="task-row">
                      <div style={{ minWidth: 0 }}>
                        <div className="task-title">{task.title}</div>
                        <div className="task-meta">
                          <span className="task-op-tag">{OPERATION_LABELS[task.operation]}</span>
                          {new Date(task.createdAt).toLocaleString()}
                        </div>
                      </div>
                      <div className="task-actions">
                        <span className={`badge badge-${task.status}`}>{task.status}</span>
                        <button
                          className="btn-icon"
                          onClick={() => setExpandedTask(expandedTask === task._id ? null : task._id)}
                          title="View details"
                        >
                          {expandedTask === task._id ? <IconChevronUp /> : <IconChevronDown />}
                        </button>
                        <button
                          className="btn-danger"
                          onClick={() => handleDelete(task._id)}
                          title="Delete task"
                        >
                          Delete
                        </button>
                      </div>
                    </div>

                    {expandedTask === task._id && (
                      <div className="task-detail">
                        {task.result && (
                          <div style={{ marginBottom: '0.75rem' }}>
                            <div className="task-detail-label">Result</div>
                            <div className="task-result-box">{task.result}</div>
                          </div>
                        )}
                        {task.logs.length > 0 && (
                          <div>
                            <div className="task-detail-label">Logs</div>
                            <div className="task-logs-box">{task.logs.join('\n')}</div>
                          </div>
                        )}
                        {!task.result && task.logs.length === 0 && (
                          <p style={{ color: 'var(--text-lo)', fontSize: '0.82rem' }}>
                            No details available yet.
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

        </div>
      </main>

      {/* --- Error toast --------------------------------------------- */}
      {error && (
        <div className="toast-error" onClick={() => setError('')} role="alert">
          ⚠ {error} <span style={{ opacity: 0.6, marginLeft: '0.5rem', fontSize: '0.75rem' }}>click to dismiss</span>
        </div>
      )}
    </div>
  );
}