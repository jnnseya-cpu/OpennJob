'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { FormEvent } from 'react';
import { errorText } from '../../../lib/api';
import { employerApi, setEmployerSession } from '../../../lib/employer-api';
import type { EmployerAuthResult } from '../../../lib/employer-api';

export default function EmployerSignInPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const r = await employerApi<EmployerAuthResult>('/employer/auth/login', { method: 'POST', auth: false, body: { email, password } });
      setEmployerSession({ accessToken: r.accessToken, expiresAt: r.expiresAt });
      router.replace('/employers/dashboard/');
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  }

  return (
    <main className="narrow" style={{ maxWidth: 520, margin: '0 auto', padding: '2rem 1rem' }}>
      <Link href="/employers/" className="small">← For employers</Link>
      <h1>Employer sign in</h1>
      <form className="card" onSubmit={submit}>
        <label className="field">
          <span>E-mail address</span>
          <input type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label className="field">
          <span>Password</span>
          <input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        {error ? <div className="note bad" role="alert">{error}</div> : null}
        <button className="btn primary" type="submit" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
      <p className="small">New here? <Link href="/employers/register/">Create an employer account</Link></p>
    </main>
  );
}
