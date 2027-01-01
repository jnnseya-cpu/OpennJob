/**
 * Employer job-posting packages for OpennJob.
 *
 * Candidates pay per AI use (see billing.ts). Employers pay a different way: they buy a package of
 * job-post credits and spend one credit per job they post to the board (a 30-day listing). Money is
 * held as an integer number of minor units (pence) of one currency, never a float, so sums never
 * drift. The prices here are the owner's published figures (6 October 2026 onward) and are the final
 * amount the employer pays; VAT is off by default (the owner is not VAT-registered) and is added only
 * when a VAT rate is configured — see {@link grossMinor}.
 *
 * This module is pure: no framework, no I/O. The employer-accounts feature is gated by
 * OPENNJOB_EMPLOYER_ACCOUNTS_ENABLED in apps/api; nothing here runs unless that flag is on.
 */

import type { EmployerPostEntry } from './types';

/** How many days a posted job stays live on the board. */
export const EMPLOYER_LISTING_DAYS = 30;

/**
 * A job-posting package an employer can buy. `priceMinor` is the final price the employer pays before
 * any configured VAT; `posts` is how many job-post credits it grants. The `free` package is granted
 * once per employer, not bought (see {@link FREE_POST_REFERENCE}).
 */
export interface EmployerPackage {
  /** Stable id used in the ledger reference and the checkout. */
  id: 'free' | 'single' | 'team' | 'business';
  label: string;
  /** Job-post credits this package grants. */
  posts: number;
  /** Price in minor units (pence), before VAT. Zero for the free package. */
  priceMinor: number;
  /** One-line description for the pricing UI. */
  blurb: string;
}

/**
 * The owner's published employer packages (GBP). These are the final prices (the owner is not
 * VAT-registered). The free package is a single introductory post for a new employer, granted once.
 */
export const EMPLOYER_PACKAGES: readonly EmployerPackage[] = [
  { id: 'free', label: 'First post', posts: 1, priceMinor: 0, blurb: 'One free job post for a new employer.' },
  { id: 'single', label: 'Single', posts: 1, priceMinor: 2500, blurb: 'One job post, live for 30 days.' },
  { id: 'team', label: 'Team', posts: 5, priceMinor: 9500, blurb: 'Five posts (£19 each); credits valid 12 months.' },
  { id: 'business', label: 'Business', posts: 20, priceMinor: 30000, blurb: 'Twenty posts (£15 each); credits valid 12 months.' },
];

/** The paid packages (everything but the free introductory post). */
export const PAID_EMPLOYER_PACKAGES: readonly EmployerPackage[] = EMPLOYER_PACKAGES.filter((p) => p.priceMinor > 0);

/** The ledger reference of an employer's one-time free introductory post. */
export const FREE_POST_REFERENCE = 'free-post';

/** Look up a package by id, or undefined if none matches. */
export function employerPackage(id: string): EmployerPackage | undefined {
  return EMPLOYER_PACKAGES.find((p) => p.id === id);
}

/** Look up a paid package by id, or undefined (the free package is never bought). */
export function paidEmployerPackage(id: string): EmployerPackage | undefined {
  return PAID_EMPLOYER_PACKAGES.find((p) => p.id === id);
}

/**
 * The VAT due on a net amount (minor units) at a VAT rate given as a percentage, rounded to the
 * nearest minor unit. A zero, negative or non-finite rate (the default — the owner is not
 * VAT-registered) yields no VAT. Never charge VAT unless the business is VAT-registered.
 */
export function vatMinor(netMinor: number, vatRatePercent: number): number {
  if (!Number.isFinite(netMinor) || netMinor <= 0) return 0;
  if (!Number.isFinite(vatRatePercent) || vatRatePercent <= 0) return 0;
  return Math.round((netMinor * vatRatePercent) / 100);
}

/** The gross amount (minor units) the employer pays: net price plus any configured VAT. */
export function grossMinor(netMinor: number, vatRatePercent: number): number {
  const net = Number.isFinite(netMinor) && netMinor > 0 ? Math.round(netMinor) : 0;
  return net + vatMinor(net, vatRatePercent);
}

/** The balance (job-post credits) from an employer's ledger entries. */
export function postBalanceOf(entries: readonly EmployerPostEntry[]): number {
  return entries.reduce((sum, e) => sum + Math.round(e.posts), 0);
}

/** Whether the employer has already received their one free introductory post. */
export function hasClaimedFreePost(entries: readonly EmployerPostEntry[]): boolean {
  return entries.some((e) => e.reference === FREE_POST_REFERENCE);
}
