'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { errorText } from '../../../lib/api';
import { formatMinor } from '../../../lib/core';
import { clearEmployerSession, employerApi, isEmployerSignedIn } from '../../../lib/employer-api';
import type { EmployerMe } from '../../../lib/employer-api';

const BUY_NOTICES: Record<string, string> = {
  success: 'Payment received. Your posts are being added — refresh in a moment if the balance has not updated.',
  cancelled: 'Payment cancelled. Nothing was charged.',
};

function Dashboard() {
  const router = useRouter();
  const params = useSearchParams();
  const [me, setMe] = useState<EmployerMe | undefined>();
  const [loadError, setLoadError] = useState('');
  const [msg, setMsg] = useState(BUY_NOTICES[params?.get('buy') ?? ''] ?? '');
  const [busy, setBusy] = useState('');

  // Post-a-job form.
  const [title, setTitle] = useState('');
  const [city, setCity] = useState('');
  const [country, setCountry] = useState('GB');
  const [applyUrl, setApplyUrl] = useState('');
  const [description, setDescription] = useState('');
  const [postMsg, setPostMsg] = useState('');

  const load = useCallback(async () => {
    try {
      setMe(await employerApi<EmployerMe>('/employer/me'));
    } catch (err) {
      setLoadError(errorText(err));
    }
  }, []);

  useEffect(() => {
    if (!isEmployerSignedIn()) {
      router.replace('/employers/signin/');
      return;
    }
    void load();
  }, [router, load]);

  async function claimFree() {
    setBusy('free');
    setMsg('');
    try {
      await employerApi('/employer/me/free-post', { method: 'POST', body: {} });
      await load();
      setMsg('Your free post has been added.');
    } catch (err) {
      setMsg(errorText(err));
    } finally {
      setBusy('');
    }
  }

  async function buy(packageId: string) {
    setBusy(packageId);
    setMsg('');
    try {
      const r = await employerApi<{ available: boolean; redirectUrl?: string; message?: string }>('/employer/me/checkout', { method: 'POST', body: { packageId } });
      if (r.available && r.redirectUrl) {
        window.location.href = r.redirectUrl;
        return;
      }
      setMsg(r.message ?? 'Buying a package is not available yet.');
    } catch (err) {
      setMsg(errorText(err));
    } finally {
      setBusy('');
    }
  }

  async function postJob(e: FormEvent) {
    e.preventDefault();
    setBusy('post');
    setPostMsg('');
    try {
      await employerApi('/employer/me/jobs', { method: 'POST', body: { title, city, country: country.trim().toUpperCase(), applyUrl, description } });
      setTitle('');
      setCity('');
      setApplyUrl('');
      setDescription('');
      await load();
      setPostMsg('Your job is live on the board.');
    } catch (err) {
      setPostMsg(errorText(err));
    } finally {
      setBusy('');
    }
  }

  function signOut() {
    clearEmployerSession();
    router.replace('/employers/signin/');
  }

  if (loadError) {
    return (
      <main className="narrow" style={{ maxWidth: 760, margin: '0 auto', padding: '2rem 1rem' }}>
        <div className="note bad" role="alert">{loadError}</div>
        <p><Link href="/employers/signin/">Sign in again</Link></p>
      </main>
    );
  }
  if (!me) return <main className="narrow" style={{ maxWidth: 760, margin: '0 auto', padding: '2rem 1rem' }}><p>Loading…</p></main>;

  const verified = me.employer.emailVerified;
  const canPost = verified && me.balance >= 1;

  return (
    <main className="narrow" style={{ maxWidth: 760, margin: '0 auto', padding: '2rem 1rem' }}>
      <header className="row" style={{ justifyContent: 'space-between', alignItems: 'baseline', flexWrap: 'wrap', gap: 8 }}>
        <div>
          <Link href="/employers/" className="small">← For employers</Link>
          <h1 style={{ margin: '4px 0 0' }}>{me.employer.companyName}</h1>
          <span className="muted small">{me.employer.email}</span>
        </div>
        <button type="button" className="link" onClick={signOut}>Sign out</button>
      </header>

      {msg ? <div className="note ok" role="status">{msg}</div> : null}
      {!verified ? (
        <div className="note bad" role="alert">
          Confirm your e-mail before posting. We sent a link to {me.employer.email} — open it to finish.
        </div>
      ) : null}

      <section className="card" style={{ marginTop: 16 }}>
        <h2 style={{ marginTop: 0 }}>Post credits</h2>
        <p style={{ fontSize: '1.6rem', margin: '4px 0' }}>{me.balance} <span className="muted small">{me.balance === 1 ? 'post' : 'posts'} available</span></p>
        {me.freePostAvailable ? (
          <button type="button" className="btn" disabled={!verified || busy === 'free'} onClick={claimFree}>
            {busy === 'free' ? 'Adding…' : 'Claim your free post'}
          </button>
        ) : null}
      </section>

      <section style={{ marginTop: 16 }}>
        <h2>Buy a package</h2>
        {me.vatPercent > 0 ? <p className="small muted">Prices below include {me.vatPercent}% VAT.</p> : null}
        {!me.payments.available ? <p className="small muted">Paying in-app is not set up yet. Ask the operator to add credits for now.</p> : null}
        <div className="topups" style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))' }}>
          {me.packages.filter((p) => p.grossMinor > 0).map((p) => (
            <div key={p.id} className="card" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <strong>{p.label}</strong>
              <span style={{ fontSize: '1.3rem' }}>{formatMinor(p.grossMinor, me.currency)}</span>
              <span className="small muted">{p.posts} {p.posts === 1 ? 'post' : 'posts'}{p.vatMinor > 0 ? ` (incl. ${formatMinor(p.vatMinor, me.currency)} VAT)` : ''}</span>
              <button type="button" className="btn primary" disabled={!verified || !me.payments.available || busy === p.id} onClick={() => buy(p.id)}>
                {busy === p.id ? 'Opening…' : 'Buy'}
              </button>
            </div>
          ))}
        </div>
      </section>

      <section style={{ marginTop: 16 }}>
        <h2>Post a job</h2>
        <form className="card" onSubmit={postJob}>
          <label className="field"><span>Job title</span><input type="text" required value={title} onChange={(e) => setTitle(e.target.value)} /></label>
          <label className="field"><span>City</span><input type="text" required value={city} onChange={(e) => setCity(e.target.value)} /></label>
          <label className="field"><span>Country (2-letter code)</span><input type="text" required maxLength={2} value={country} onChange={(e) => setCountry(e.target.value)} style={{ textTransform: 'uppercase', maxWidth: 120 }} /></label>
          <label className="field"><span>Application link (http/https)</span><input type="url" required value={applyUrl} onChange={(e) => setApplyUrl(e.target.value)} placeholder="https://…" /></label>
          <label className="field"><span>Description</span><textarea required rows={6} value={description} onChange={(e) => setDescription(e.target.value)} /></label>
          {postMsg ? <div className={`note ${postMsg.includes('live') ? 'ok' : 'bad'}`} role="status">{postMsg}</div> : null}
          <button type="submit" className="btn primary" disabled={!canPost || busy === 'post'}>
            {busy === 'post' ? 'Posting…' : 'Post job (uses 1 credit)'}
          </button>
          {!canPost ? <p className="small muted">{!verified ? 'Confirm your e-mail to post.' : 'Claim your free post or buy a package first.'}</p> : null}
        </form>
      </section>

      <section style={{ marginTop: 16 }}>
        <h2>Your posts</h2>
        {me.posts.length === 0 ? <p className="muted">No posts yet.</p> : (
          <ul className="list">
            {me.posts.map((p) => (
              <li key={p.id} className="card" style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'baseline' }}>
                <span>
                  <strong>{p.title ?? p.jobId}</strong>
                  {p.location ? <span className="muted small"> · {p.location}</span> : null}
                  <br />
                  <span className="muted small">{p.live ? `Live until ${new Date(p.expiresAt).toLocaleDateString('en-GB')}` : 'Expired'}</span>
                </span>
                {p.url ? <a className="small" href={p.url} target="_blank" rel="noreferrer noopener">View</a> : null}
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}

export default function EmployerDashboardPage() {
  return (
    <Suspense fallback={null}>
      <Dashboard />
    </Suspense>
  );
}
