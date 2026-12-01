import { useState } from 'react';
import LOGO from '../legacy/logo.json';
import { useSession } from '../state/session.jsx';
import { Field } from './Field.jsx';

/* Sign-in. Access is by invitation only; the server enforces lock-out (5 wrong passwords = 15 minutes) and returns the message shown here. */
export function Login({ notice }) {
  const { login } = useSession();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(ev) {
    ev.preventDefault(); setError(''); setBusy(true);
    try { await login(email, password); }
    catch (e) { setError(e.message); setBusy(false); }
  }

  return (
    <div className="login">
      <form className="card stack" id="lg" autoComplete="on" onSubmit={submit}>
        <div><img className="logo" src={LOGO.uri} alt="VGSIPL" /><div className="muted">Manufacturing ERP</div></div>
        {notice ? <div className="banner warn">{notice}</div> : null}
        <Field label="Email" id="f-email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} />
        <Field label="Password" id="f-password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        {error ? <div className="banner crit" id="lg-e" role="alert">{error}</div> : null}
        <button className="btn primary" id="lg-go" style={{ height: 34, justifyContent: 'center' }} disabled={busy}>Sign in</button>
        <div className="small muted">Access is by invitation only. Your Super Admin sends the invitation to your email.</div>
      </form>
    </div>
  );
}
