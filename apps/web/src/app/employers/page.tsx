import Link from 'next/link';
import { EMPLOYER_PACKAGES, EMPLOYER_LISTING_DAYS, formatMinor } from '../../lib/core';

export const metadata = { title: 'For employers · OpennJob', description: 'Post jobs to OpennJob and reach candidates. Simple job-posting packages, no subscription.' };

export default function EmployersPage() {
  return (
    <main className="narrow" style={{ maxWidth: 820, margin: '0 auto', padding: '2rem 1rem' }}>
      <header className="row" style={{ justifyContent: 'space-between', alignItems: 'baseline', flexWrap: 'wrap', gap: 8 }}>
        <Link href="/" className="brand-home" aria-label="OpennJob home">
          <b>OpennJob</b> <span className="muted small">for employers</span>
        </Link>
        <span className="row" style={{ gap: 12 }}>
          <Link className="small" href="/employers/signin/">Sign in</Link>
          <Link className="btn" href="/employers/register/">Create an employer account</Link>
        </span>
      </header>

      <article className="prose" style={{ marginTop: '1.5rem' }}>
        <h1>Post your jobs on OpennJob</h1>
        <p>
          Reach candidates who are actively applying. Each post goes live on the OpennJob board for{' '}
          {EMPLOYER_LISTING_DAYS} days, is discoverable in search, and is automatically scored and matched against
          candidates&rsquo; CVs — so the right people see it. No subscription: you buy a package of job posts and use
          them when you need them.
        </p>
        <p className="small muted">
          OpennJob is a new board. These prices are introductory. Every post is treated the same — there are no paid
          &ldquo;featured&rdquo; or boosted tiers.
        </p>

        <h2>Packages</h2>
        <div className="topups" style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))' }}>
          {EMPLOYER_PACKAGES.map((p) => (
            <div key={p.id} className="card" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <strong>{p.label}</strong>
              <span style={{ fontSize: '1.4rem' }}>{p.priceMinor === 0 ? 'Free' : formatMinor(p.priceMinor, 'GBP')}</span>
              <span className="small muted">
                {p.posts} job {p.posts === 1 ? 'post' : 'posts'}
                {p.priceMinor > 0 ? ` · ${formatMinor(Math.round(p.priceMinor / p.posts), 'GBP')} each` : ''}
              </span>
              <span className="small">{p.blurb}</span>
            </div>
          ))}
        </div>
        <p className="small muted">
          Prices are in GBP and are the amount you pay. Package credits are valid for 12 months. A new employer gets
          one free post to try it. (If VAT becomes chargeable, it is shown and added at checkout.)
        </p>

        <h2>How it works</h2>
        <ol>
          <li>Create an employer account and confirm your e-mail.</li>
          <li>Claim your free post, or buy a package.</li>
          <li>Post a job — it goes live on the board for {EMPLOYER_LISTING_DAYS} days and is matched to candidates.</li>
        </ol>

        <p style={{ marginTop: '1.5rem' }}>
          <Link className="btn primary" href="/employers/register/">Create an employer account</Link>{' '}
          <Link className="btn" href="/employers/signin/">Sign in</Link>
        </p>
        <p className="small muted">
          Looking for a job instead? <Link href="/">OpennJob for candidates</Link>.
        </p>
      </article>
    </main>
  );
}
