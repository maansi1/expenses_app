import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, setToken, setCurrentUser } from '../api';

export default function Login() {
  const [mode, setMode] = useState('login');
  const [form, setForm] = useState({ name: '', email: '', password: '' });
  const [error, setError] = useState('');
  const navigate = useNavigate();

  async function submit(e) {
    e.preventDefault();
    setError('');
    try {
      const path = mode === 'login' ? '/auth/login' : '/auth/register';
      const data = await api(path, { method: 'POST', body: form });
      setToken(data.token);
      setCurrentUser(data.user);
      navigate('/groups');
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div className="container" style={{ maxWidth: 400 }}>
      <div className="card">
        <h2>{mode === 'login' ? 'Log in' : 'Register'}</h2>
        <form onSubmit={submit}>
          {mode === 'register' && (
            <div style={{ marginBottom: 8 }}>
              <input
                placeholder="Name"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                style={{ width: '100%' }}
              />
            </div>
          )}
          <div style={{ marginBottom: 8 }}>
            <input
              placeholder="Email"
              type="email"
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
              style={{ width: '100%' }}
            />
          </div>
          <div style={{ marginBottom: 8 }}>
            <input
              placeholder="Password"
              type="password"
              value={form.password}
              onChange={(e) => setForm({ ...form, password: e.target.value })}
              style={{ width: '100%' }}
            />
          </div>
          {error && <p style={{ color: 'red' }}>{error}</p>}
          <button type="submit" style={{ width: '100%' }}>
            {mode === 'login' ? 'Log in' : 'Register'}
          </button>
        </form>
        <p className="muted" style={{ marginTop: 12 }}>
          {mode === 'login' ? "Don't have an account?" : 'Already have an account?'}{' '}
          <a href="#" onClick={() => setMode(mode === 'login' ? 'register' : 'login')}>
            {mode === 'login' ? 'Register' : 'Log in'}
          </a>
        </p>
        <p className="muted">
          Seeded users (after running <code>npm run seed</code>): aisha@flat.test,
          rohan@flat.test, priya@flat.test, meera@flat.test, dev@flat.test, sam@flat.test —
          password <code>password123</code>
        </p>
      </div>
    </div>
  );
}
