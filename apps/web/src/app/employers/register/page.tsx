'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { errorText } from '../../../lib/api';
import { employerApi, setEmployerSession } from '../../../lib/employer-api';
import type { EmployerAuthResult } from '../../../lib/employer-api';

interface Versions { termsVersion: string; privacyVersion: string }

export default function EmployerRegisterPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [accept, setAccept] = useState(false);
  const [versions, setVersions] = useState<Versions | undefined>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    // The terms/privacy versions the account must accept come from the same public endpoint the
    // candidate app uses.
    employerApi<Versions>('/auth/versions', { auth: false })
      .then(setVersions)
      .catch(() => setVersions(undefined));
  }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!versions) {
      setError('Could not load the current terms. Try again in a moment.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const r = await employerApi<EmployerAuthResult>('/employer/auth/register', {
        method: 'POST',
        auth: false,
        body: { email, password, companyName, acceptedTermsVersion: versions.termsVersion, acceptedPrivacyVersion: versions.privacyVersion },
      });
      setEmployerSession({ accessToken: r.accessToken, expiresAt: r.expiresAt });
      router.replace('/employers/dashboard/?welcome=1');
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  }

  return (
    <main className="narrow" style={{ maxWidth: 560, margin: '0 auto', padding: '2rem 1rem' }}>
      <Link href="/employers/" className="small">← For employers</Link>
      <h1>Create an employer account</h1>
      <form className="card" onSubmit={submit}>
        <label className="field">
          <span>Company or organisation name</span>
          <input type="text" required value={companyName} onChange={(e) => setCompanyName(e.target.value)} />
        </label>
        <label className="field">
          <span>Work e-mail address</span>
          <input type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label className="field">
          <span>Password</span>
          <input type="password" autoComplete="new-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
          <span className="muted small">At least 12 characters.</span>
        </label>
        <label className={`confirm ${accept ? 'on' : ''}`}>
          <input type="checkbox" checked={accept} required onChange={(e) => setAccept(e.target.checked)} />
          <span>
            I accept the <Link href="/terms/">terms</Link> and <Link href="/privacy/">privacy notice</Link>.
          </span>
        </label>
        {error ? <div className="note bad" role="alert">{error}</div> : null}
        <button className="btn primary" type="submit" disabled={busy || !accept}>
          {busy ? 'Creating…' : 'Create account'}
        </button>
      </form>
      <p className="small">Already have an employer account? <Link href="/employers/signin/">Sign in</Link></p>
    </main>
  );
}
