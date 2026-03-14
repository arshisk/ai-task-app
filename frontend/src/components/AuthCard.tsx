'use client';

import { useState, FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { loginUser, registerUser, setAccessToken, setCurrentUser } from '@/services/api';

interface AuthCardProps {
  initialFlipped?: boolean;
}

export default function AuthCard({ initialFlipped = false }: AuthCardProps) {
  const router = useRouter();
  const [flipped, setFlipped] = useState(initialFlipped);

  // Login form state
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [loginError, setLoginError] = useState('');
  const [loginLoading, setLoginLoading] = useState(false);

  // Register form state
  const [regName, setRegName] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [regError, setRegError] = useState('');
  const [regLoading, setRegLoading] = useState(false);

  const extractError = (err: unknown, fallback: string): string => {
    if (typeof err === 'object' && err !== null && 'response' in err) {
      const axiosErr = err as { response?: { data?: { error?: string } } };
      return axiosErr.response?.data?.error || fallback;
    }
    return err instanceof Error ? err.message : fallback;
  };

  const handleLogin = async (e: FormEvent) => {
    e.preventDefault();
    setLoginError('');
    setLoginLoading(true);
    try {
      const data = await loginUser(loginEmail, loginPassword);
      setAccessToken(data.accessToken);
      setCurrentUser(data.user);
      router.push('/dashboard');
    } catch (err) {
      setLoginError(extractError(err, 'Invalid email or password.'));
    } finally {
      setLoginLoading(false);
    }
  };

  const handleRegister = async (e: FormEvent) => {
    e.preventDefault();
    setRegError('');
    setRegLoading(true);
    try {
      const data = await registerUser(regName, regEmail, regPassword);
      setAccessToken(data.accessToken);
      setCurrentUser(data.user);
      router.push('/dashboard');
    } catch (err) {
      setRegError(extractError(err, 'Registration failed. Please try again.'));
    } finally {
      setRegLoading(false);
    }
  };

  return (
    <div className="auth-page">
      <div className="auth-grid" />
      <div className="auth-glow auth-glow-1" />
      <div className="auth-glow auth-glow-2" />

      <div className="flip-container">
        <div className={`flip-inner${flipped ? ' is-flipped' : ''}`}>

          {/* ─── FRONT — Login ─────────────────────────────────────── */}
          <div className="flip-face">
            <div className="auth-brand">
              <div className="auth-brand-icon">⚡</div>
              <span className="auth-brand-name">AI Task Platform</span>
            </div>

            <h1 className="auth-title">Welcome back</h1>
            <p className="auth-subtitle">Sign in to continue to your workspace</p>

            {loginError && <div className="auth-error">{loginError}</div>}

            <form
              onSubmit={handleLogin}
              style={{ display: 'flex', flexDirection: 'column', flex: 1 }}
            >
              <div className="auth-field">
                <label className="auth-label" htmlFor="l-email">Email address</label>
                <input
                  id="l-email"
                  className="auth-input"
                  type="email"
                  placeholder="you@example.com"
                  value={loginEmail}
                  onChange={(e) => setLoginEmail(e.target.value)}
                  required
                  autoComplete="email"
                />
              </div>

              <div className="auth-field">
                <label className="auth-label" htmlFor="l-password">Password</label>
                <input
                  id="l-password"
                  className="auth-input"
                  type="password"
                  placeholder="••••••••"
                  value={loginPassword}
                  onChange={(e) => setLoginPassword(e.target.value)}
                  required
                  minLength={8}
                  autoComplete="current-password"
                />
              </div>

              <button className="auth-btn" type="submit" disabled={loginLoading}>
                {loginLoading ? 'Signing in…' : 'Sign in →'}
              </button>
            </form>

            <div className="auth-divider"><span>OR</span></div>
            <div className="auth-switch">
              Don&apos;t have an account?
              <button
                className="auth-switch-btn"
                type="button"
                onClick={() => { setLoginError(''); setFlipped(true); }}
              >
                Create one
              </button>
            </div>
          </div>

          {/* ─── BACK — Register ───────────────────────────────────── */}
          <div className="flip-face flip-back">
            <div className="auth-brand">
              <div className="auth-brand-icon">⚡</div>
              <span className="auth-brand-name">AI Task Platform</span>
            </div>

            <h1 className="auth-title">Create account</h1>
            <p className="auth-subtitle">Join and start processing tasks with AI</p>

            {regError && <div className="auth-error">{regError}</div>}

            <form
              onSubmit={handleRegister}
              style={{ display: 'flex', flexDirection: 'column', flex: 1 }}
            >
              <div className="auth-field">
                <label className="auth-label" htmlFor="r-name">Full name</label>
                <input
                  id="r-name"
                  className="auth-input"
                  type="text"
                  placeholder="John Doe"
                  value={regName}
                  onChange={(e) => setRegName(e.target.value)}
                  required
                  minLength={2}
                  autoComplete="name"
                />
              </div>

              <div className="auth-field">
                <label className="auth-label" htmlFor="r-email">Email address</label>
                <input
                  id="r-email"
                  className="auth-input"
                  type="email"
                  placeholder="you@example.com"
                  value={regEmail}
                  onChange={(e) => setRegEmail(e.target.value)}
                  required
                  autoComplete="email"
                />
              </div>

              <div className="auth-field">
                <label className="auth-label" htmlFor="r-password">Password</label>
                <input
                  id="r-password"
                  className="auth-input"
                  type="password"
                  placeholder="Min. 8 characters"
                  value={regPassword}
                  onChange={(e) => setRegPassword(e.target.value)}
                  required
                  minLength={8}
                  autoComplete="new-password"
                />
              </div>

              <button className="auth-btn" type="submit" disabled={regLoading}>
                {regLoading ? 'Creating account…' : 'Create account →'}
              </button>
            </form>

            <div className="auth-divider"><span>OR</span></div>
            <div className="auth-switch">
              Already have an account?
              <button
                className="auth-switch-btn"
                type="button"
                onClick={() => { setRegError(''); setFlipped(false); }}
              >
                Sign in
              </button>
            </div>
          </div>

        </div>
      </div>
    </div>
  );
}
