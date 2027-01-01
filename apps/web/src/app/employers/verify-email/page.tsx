'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { errorText } from '../../../lib/api';
import { employerApi } from '../../../lib/employer-api';

function Verify() {
  const token = useSearchParams()?.get('token') ?? '';
  const [state, setState] = useState<'working' | 'done' | 'error'>('working');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!token) {
      setState('error');
      setError('This link is missing its confirmation code.');
      return;
    }
    employerApi<{ ok: boolean }>('/employer/auth/verify-email', { method: 'POST', auth: false, body: { token } })
      .then(() => setState('done'))
      .catch((err) => {
        setState('error');
        setError(errorText(err));
      });
  }, [token]);

  return (
    <main className="narrow" style={{ maxWidth: 520, margin: '0 auto', padding: '2rem 1rem' }}>
      <h1>Confirm your e-mail</h1>
      {state === 'working' ? <p>Confirming…</p> : null}
      {state === 'done' ? (
        <div className="note ok" role="status">
          <p>Your e-mail is confirmed. You can now post jobs.</p>
          <p><Link className="btn primary" href="/employers/dashboard/">Go to your dashboard</Link></p>
        </div>
      ) : null}
      {state === 'error' ? (
        <div className="note bad" role="alert">
          <p>{error}</p>
          <p><Link href="/employers/signin/">Sign in</Link> and request a new link.</p>
        </div>
      ) : null}
    </main>
  );
}

export default function EmployerVerifyEmailPage() {
  return (
    <Suspense fallback={null}>
      <Verify />
    </Suspense>
  );
}
