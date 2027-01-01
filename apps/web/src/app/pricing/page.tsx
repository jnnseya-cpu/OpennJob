import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = { title: 'Pricing · OpennJob' };

export default function PricingPage() {
  return (
    <article className="prose">
      <h2>Pricing</h2>
      <p>
        OpennJob is pay-as-you-go. There is no subscription and no lock-in. You only spend credit when OpennJob uses AI on your
        behalf — finding and scoring jobs, writing a tailored CV or a supporting statement. Everything that is just organising your
        own campaign — the tracker, the evidence vault, the daily plan, capturing opportunities and building your application pack —
        does not use AI and costs nothing.
      </p>

      <h3>Your first three months</h3>
      <p>
        New accounts get <b>£1 of free credit a month for the first three months</b> — enough to try OpennJob end to end without
        paying anything. It is added automatically; you do not need a card to start.
      </p>

      <h3>How credit works</h3>
      <p>
        Credit is measured in <b>ACUs</b> (AI Credit Units). <b>1 ACU = 1p</b>, so <b>100 ACU = £1</b>. When OpennJob does a piece of
        AI work it draws the matching number of ACUs from your balance, and you can always see what each action cost. The ACU price
        already includes everything — there is no separate per-token bill to work out.
      </p>

      <h3>Top-ups</h3>
      <p>Add credit whenever you want, in whatever amount suits you. The larger top-ups include bonus credit:</p>
      <table>
        <thead>
          <tr>
            <th>You pay</th>
            <th>Credit you get</th>
            <th>Bonus</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>£10</td>
            <td>1,000 ACU</td>
            <td>—</td>
          </tr>
          <tr>
            <td>£20</td>
            <td>2,200 ACU</td>
            <td>+10%</td>
          </tr>
          <tr>
            <td>£30</td>
            <td>3,600 ACU</td>
            <td>+20%</td>
          </tr>
        </tbody>
      </table>
      <p className="small muted">
        Card payments are handled by Stripe; the card processing fee is shown and added at checkout. You manage your balance and
        top up from your <Link href="/account/">Account</Link> once you are signed in.
      </p>

      <h3>What you are paying for</h3>
      <ul>
        <li>Finding and scoring jobs against your CV.</li>
        <li>Writing a tailored CV and a supporting statement, checked against your own words.</li>
        <li>Interview preparation drawn from your confirmed evidence.</li>
      </ul>
      <p className="small muted">
        OpennJob is an early build — no job or interview is guaranteed. It prepares applications and, where you allow it, sends them;
        you remain responsible for what is submitted in your name. See <Link href="/how-it-works/">How it works</Link> for the detail.
      </p>

      <h3>Employers</h3>
      <p>
        Hiring? Employers pay per job post, not per month. Buy a package of posts and use them when you need them — each post
        goes live on the board for 30 days and is matched to candidates. New employers get one free post to try it. See{' '}
        <Link href="/employers/">For employers</Link> for the packages and to create an employer account.
      </p>
    </article>
  );
}
