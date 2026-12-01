import { useState } from 'react';
import { Field } from '../components/Field.jsx';
import { useToast } from '../components/Toasts.jsx';
import { useSession } from '../state/session.jsx';
import { go } from '../lib/useHash.js';

/* Change password (auth.changePassword). Forced after a first sign-in; the server checks the current password and the 8+ letters-and-numbers rule. */
export function PasswordPage({ forced }) {
  const { api, passwordChanged } = useSession();
  const toast = useToast();
  const [f, setF] = useState({ current: '', next: '', again: '' });
  const [errs, setErrs] = useState({});
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  async function save() {
    if (f.next !== f.again) { setErrs({ again: 'The two passwords do not match.' }); return; }
    setErrs({});
    try {
      await api('auth.changePassword', { current: f.current, next: f.next });
      passwordChanged(); toast('Password changed'); go('#home');
    } catch (e) { setErrs({ [e.code === 'AUTH_FAILED' ? 'current' : 'next']: e.message }); }
  }

  return (
    <>
      <div className="page-head"><div><h1>Change password</h1>{forced ? <div className="sub">You must set a new password before continuing.</div> : null}</div></div>
      <div className="panel" style={{ maxWidth: 460 }}>
        <div className="pb stack">
          <Field label="Current password" id="f-current" type="password" autoComplete="current-password" value={f.current} onChange={set('current')} error={errs.current} />
          <Field label="New password" id="f-next" type="password" autoComplete="new-password" value={f.next} onChange={set('next')} error={errs.next} hint="8+ characters with letters and numbers." />
          <Field label="Repeat new password" id="f-again" type="password" autoComplete="new-password" value={f.again} onChange={set('again')} error={errs.again} />
          <div><button className="btn primary" id="pw-save" onClick={save}>Change password</button></div>
        </div>
      </div>
    </>
  );
}
