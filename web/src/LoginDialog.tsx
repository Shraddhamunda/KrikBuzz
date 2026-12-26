import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, type Session } from './api';

export function LoginDialog({ onDone }: { onDone: (session: Session | null) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [mode, setMode] = useState<'signup' | 'login'>('signup');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const element = dialog.current!;
    if (!element.open) element.showModal();
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true);
    setError('');
    try {
      onDone(await api<Session>(`/auth/${mode}`, { body: form }));
    } catch (reason) {
      setError((reason as Error).message);
      setBusy(false);
    }
  }

  const signup = mode === 'signup';
  return (
    <dialog
      ref={dialog}
      className="login"
      aria-labelledby="login-title"
      onCancel={(event) => {
        event.preventDefault();
        onDone(null);
      }}
      onClick={(event) => event.target === dialog.current && onDone(null)}
    >
      <form onSubmit={submit}>
        <h2 id="login-title">{signup ? 'Join the match' : 'Welcome back'}</h2>
        <p>You need an account to predict overs and chat. Watching is open to everyone.</p>
        {signup && (
          <label>
            Name
            <input name="name" autoComplete="nickname" required maxLength={60} autoFocus />
            <small>Shown on the leaderboard and in chat</small>
          </label>
        )}
        <label>
          Email
          <input name="email" type="email" autoComplete="email" required />
        </label>
        <label>
          Password
          <input name="password" type="password" autoComplete={signup ? 'new-password' : 'current-password'} required minLength={signup ? 6 : 1} />
          {signup && <small>At least 6 characters</small>}
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary" disabled={busy}>
          {busy ? 'One moment' : signup ? 'Sign up' : 'Log in'}
        </button>
        <div className="login-foot">
          <button type="button" className="text" onClick={() => { setMode(signup ? 'login' : 'signup'); setError(''); }}>
            {signup ? 'I already have an account' : 'Create an account'}
          </button>
          <button type="button" className="text" onClick={() => onDone(null)}>Cancel</button>
        </div>
      </form>
    </dialog>
  );
}
