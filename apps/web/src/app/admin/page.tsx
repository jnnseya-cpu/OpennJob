'use client';

import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { errorText } from '../../lib/api';
import {
  adminAccount,
  adminEnroll,
  adminLogin,
  adminMfa,
  clearAdminSession,
  getAdminSession,
  operatorCredit,
  operatorPause,
  operatorStatus,
  setAdminSession,
} from '../../lib/admin';
import type { AdminAccount, OperatorStatus } from '../../lib/admin';

type Phase = 'loading' | 'password' | 'mfa' | 'enroll' | 'dashboard';

export default function AdminPage() {
  const [phase, setPhase] = useState<Phase>('loading');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  // Held between sign-in steps. The secret/otpauth are shown once, to set up an authenticator app.
  const [challengeToken, setChallengeToken] = useState('');
  const [enrollToken, setEnrollToken] = useState('');
  const [enrolSecret, setEnrolSecret] = useState('');
  const [otpauthUri, setOtpauthUri] = useState('');
  // Dashboard data.
  const [account, setAccount] = useState<AdminAccount | undefined>();
  const [status, setStatus] = useState<OperatorStatus | undefined>();

  const loadDashboard = useCallback(async () => {
    const [acc, st] = await Promise.all([adminAccount(), operatorStatus()]);
    setAccount(acc);
    setStatus(st);
    setPhase('dashboard');
  }, []);

  useEffect(() => {
    if (getAdminSession()) loadDashboard().catch(() => setPhase('password'));
    else setPhase('password');
  }, [loadDashboard]);

  function resetToPassword() {
    clearAdminSession();
    setPassword('');
    setCode('');
    setChallengeToken('');
    setEnrollToken('');
    setEnrolSecret('');
    setOtpauthUri('');
    setError('');
    setPhase('password');
  }

  async function submitPassword(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const r = await adminLogin(email, password);
      setPassword('');
      setCode('');
      if (r.mfa === 'required') {
        setChallengeToken(r.challengeToken);
        setPhase('mfa');
      } else {
        setEnrollToken(r.enrollToken);
        setEnrolSecret(r.secret);
        setOtpauthUri(r.otpauthUri);
        setPhase('enroll');
      }
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function submitCode(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const r = phase === 'enroll' ? await adminEnroll(enrollToken, code) : await adminMfa(challengeToken, code);
      setAdminSession({ accessToken: r.accessToken, expiresAt: r.expiresAt });
      setCode('');
      await loadDashboard();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="narrow" style={{ maxWidth: 680, margin: '0 auto', padding: '2rem 1rem' }}>
      <header className="row" style={{ justifyContent: 'space-between', alignItems: 'baseline' }}>
        <h1>OpennJob admin</h1>
        {phase === 'dashboard' ? (
          <button type="button" className="link" onClick={resetToPassword}>
            Sign out
          </button>
        ) : null}
      </header>
      <p className="muted small">A separate sign-in from the main app. Admin accounts are not user accounts.</p>

      {phase === 'loading' ? <p className="muted small">Loading…</p> : null}

      {phase === 'password' ? (
        <form className="card" onSubmit={submitPassword} data-testid="admin-signin">
          <label className="field">
            <span>Admin email address</span>
            <input type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
          <label className="field">
            <span>Password</span>
            <input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
          </label>
          {error ? <div className="note bad" role="alert">{error}</div> : null}
          <button className="btn primary" type="submit" disabled={busy}>
            {busy ? 'Signing in…' : 'Sign in'}
          </button>
        </form>
      ) : null}

      {phase === 'enroll' ? (
        <form className="card" onSubmit={submitCode} data-testid="admin-enroll">
          <h2>Set up two-factor authentication</h2>
          <p className="small">
            Add this account to an authenticator app (Google Authenticator, 1Password, Authy…), then enter the 6-digit code it
            shows. This is required before you can sign in.
          </p>
          <label className="field">
            <span>Setup key (type this into your app)</span>
            <input type="text" readOnly value={enrolSecret} data-testid="admin-secret" />
          </label>
          <p className="small muted" style={{ wordBreak: 'break-all' }}>
            Or use this setup link: <code>{otpauthUri}</code>
          </p>
          <label className="field">
            <span>6-digit code</span>
            <input inputMode="numeric" autoComplete="one-time-code" required value={code} onChange={(e) => setCode(e.target.value)} />
          </label>
          {error ? <div className="note bad" role="alert">{error}</div> : null}
          <button className="btn primary" type="submit" disabled={busy}>
            {busy ? 'Confirming…' : 'Confirm and sign in'}
          </button>
          <button type="button" className="link" onClick={resetToPassword}>
            Start again
          </button>
        </form>
      ) : null}

      {phase === 'mfa' ? (
        <form className="card" onSubmit={submitCode} data-testid="admin-mfa">
          <h2>Enter your code</h2>
          <p className="small">Enter the 6-digit code from your authenticator app.</p>
          <label className="field">
            <span>6-digit code</span>
            <input inputMode="numeric" autoComplete="one-time-code" required value={code} onChange={(e) => setCode(e.target.value)} />
          </label>
          {error ? <div className="note bad" role="alert">{error}</div> : null}
          <button className="btn primary" type="submit" disabled={busy}>
            {busy ? 'Checking…' : 'Sign in'}
          </button>
          <button type="button" className="link" onClick={resetToPassword}>
            Start again
          </button>
        </form>
      ) : null}

      {phase === 'dashboard' && account && status ? <Dashboard account={account} status={status} onStatus={setStatus} /> : null}
    </main>
  );
}

function Dashboard({ account, status, onStatus }: { account: AdminAccount; status: OperatorStatus; onStatus: (s: OperatorStatus) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [userId, setUserId] = useState('');
  const [amount, setAmount] = useState('');
  const [reference, setReference] = useState('');
  const [grantMsg, setGrantMsg] = useState('');

  async function togglePause() {
    setBusy(true);
    setError('');
    try {
      onStatus(await operatorPause(!status.paused));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function grant(e: FormEvent) {
    e.preventDefault();
    setGrantMsg('');
    setError('');
    const amountMinor = Number.parseInt(amount, 10);
    if (!userId.trim() || !Number.isFinite(amountMinor) || amountMinor === 0) {
      setError('Enter an account id and a non-zero amount in pence.');
      return;
    }
    try {
      const r = await operatorCredit({ userId: userId.trim(), amountMinor, ...(reference.trim() ? { reference: reference.trim() } : {}) });
      setGrantMsg(`Done. New balance: ${(r.balanceMinor / 100).toFixed(2)} ${r.currency}.`);
      setUserId('');
      setAmount('');
      setReference('');
    } catch (err) {
      setError(errorText(err));
    }
  }

  return (
    <div data-testid="admin-dashboard">
      <p className="muted small">Signed in as {account.email}.</p>

      <section className="card">
        <h2>Agent</h2>
        <p className="small">
          The application agent is currently <b>{status.paused ? 'paused for everyone' : 'running'}</b>.
        </p>
        <button className="btn" type="button" onClick={togglePause} disabled={busy} aria-pressed={status.paused}>
          {status.paused ? 'Resume the agent' : 'Pause the agent for everyone'}
        </button>
      </section>

      <section className="card">
        <h2>Application systems</h2>
        {status.systems.length === 0 ? (
          <p className="small muted">None configured.</p>
        ) : (
          <ul className="small">
            {status.systems.map((s) => (
              <li key={s.id}>
                {s.label ?? s.id}: {s.enabled ? 'enabled' : 'off'}
                {s.testOnly ? ' (test only)' : ''}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card">
        <h2>Add credit to an account</h2>
        <p className="small muted">While no payment gateway is connected, this is how prepaid credit is added. Amount is in pence; a negative amount corrects a mistake.</p>
        <form onSubmit={grant}>
          <label className="field">
            <span>Account id</span>
            <input type="text" required value={userId} onChange={(e) => setUserId(e.target.value)} />
          </label>
          <label className="field">
            <span>Amount (pence)</span>
            <input inputMode="numeric" required value={amount} onChange={(e) => setAmount(e.target.value)} />
          </label>
          <label className="field">
            <span>Reference (optional)</span>
            <input type="text" value={reference} onChange={(e) => setReference(e.target.value)} />
          </label>
          <button className="btn primary" type="submit">
            Add credit
          </button>
          {grantMsg ? <div className="note ok" role="status">{grantMsg}</div> : null}
        </form>
      </section>

      {error ? <div className="note bad" role="alert">{error}</div> : null}
    </div>
  );
}
