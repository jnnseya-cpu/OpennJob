/**
 * The employer web area talks to the API through here. A SEPARATE realm from the candidate client
 * (src/lib/api.ts): its own token (the employer access token), kept in sessionStorage under its own
 * key, so a candidate session and an employer session never share a token. No refresh token and
 * nothing personal is stored. The API address comes from the same place (apiBase()).
 */
import { ApiError, apiBase } from './api';

const EMPLOYER_SESSION_KEY = 'opennjob.employer';

export interface EmployerSession {
  accessToken: string;
  expiresAt: string;
}

function store(): Storage | undefined {
  try {
    return typeof window === 'undefined' ? undefined : window.sessionStorage;
  } catch {
    return undefined;
  }
}

export function getEmployerSession(): EmployerSession | undefined {
  try {
    const raw = store()?.getItem(EMPLOYER_SESSION_KEY);
    if (!raw) return undefined;
    const s = JSON.parse(raw) as Partial<EmployerSession>;
    if (typeof s.accessToken !== 'string' || typeof s.expiresAt !== 'string') return undefined;
    if (Date.parse(s.expiresAt) <= Date.now()) {
      clearEmployerSession();
      return undefined;
    }
    return { accessToken: s.accessToken, expiresAt: s.expiresAt };
  } catch {
    return undefined;
  }
}

export function setEmployerSession(session: EmployerSession): void {
  try {
    store()?.setItem(EMPLOYER_SESSION_KEY, JSON.stringify(session));
  } catch {
    // storage refused (private window): the session lasts for this page only
  }
}

export function clearEmployerSession(): void {
  try {
    store()?.removeItem(EMPLOYER_SESSION_KEY);
  } catch {
    // nothing to remove
  }
}

export function isEmployerSignedIn(): boolean {
  return getEmployerSession() !== undefined;
}

export interface EmployerPublic {
  id: string;
  email: string;
  companyName: string;
  createdAt: string;
  emailVerified: boolean;
}
export interface PricedPackage {
  id: string;
  label: string;
  posts: number;
  blurb: string;
  netMinor: number;
  vatMinor: number;
  grossMinor: number;
}
export interface EmployerPackages {
  currency: string;
  vatPercent: number;
  listingDays: number;
  packages: PricedPackage[];
}
export interface EmployerPostRow {
  id: string;
  jobId: string;
  postedAt: string;
  expiresAt: string;
  live: boolean;
  title?: string;
  location?: string;
  url?: string;
}
export interface EmployerMe extends EmployerPackages {
  employer: EmployerPublic;
  balance: number;
  freePostAvailable: boolean;
  entries: { id: string; kind: string; posts: number; reference: string; at: string }[];
  posts: EmployerPostRow[];
  payments: { available: boolean; provider?: string };
}
export interface EmployerAuthResult {
  employer: EmployerPublic;
  accessToken: string;
  expiresAt: string;
  verifyToken?: string;
}

function messageOf(status: number, body: unknown): string {
  if (body && typeof body === 'object') {
    const b = body as { message?: unknown; issues?: unknown };
    if (Array.isArray(b.issues) && b.issues.length) {
      const parts = b.issues
        .filter((i): i is { path: string; message: string } => typeof i === 'object' && i !== null && typeof (i as { message?: unknown }).message === 'string')
        .map((i) => (i.path ? `${i.path}: ${i.message}` : i.message));
      if (parts.length) return `Please check: ${parts.join('; ')}.`;
    }
    if (Array.isArray(b.message)) return b.message.filter((m) => typeof m === 'string').join(' ');
    if (typeof b.message === 'string' && b.message) return b.message;
  }
  if (status === 429) return 'Too many attempts. Wait a minute and try again.';
  if (status >= 500) return 'The OpennJob service had a problem. Try again later.';
  return `The request was refused (${status}).`;
}

export interface EmployerRequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  body?: unknown;
  /** false for the public routes (register, sign in, verify, packages). */
  auth?: boolean;
}

export async function employerApi<T>(path: string, options: EmployerRequestOptions = {}): Promise<T> {
  const { method = 'GET', body, auth = true } = options;
  const headers: Record<string, string> = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (auth) {
    const session = getEmployerSession();
    if (!session) {
      clearEmployerSession();
      throw new ApiError(401, 'Your employer session has ended. Sign in again.');
    }
    headers.Authorization = `Bearer ${session.accessToken}`;
  }
  const base = await apiBase();
  let res: Response;
  try {
    res = await fetch(`${base}${path}`, {
      method,
      headers,
      credentials: 'omit',
      cache: 'no-store',
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  } catch {
    throw new ApiError(0, 'The OpennJob service could not be reached. Check your connection and try again.');
  }
  const text = await res.text();
  let parsed: unknown;
  try {
    parsed = text ? JSON.parse(text) : undefined;
  } catch {
    parsed = undefined;
  }
  if (!res.ok) {
    if (res.status === 401 && auth) {
      clearEmployerSession();
      throw new ApiError(401, 'Your employer session has ended. Sign in again.');
    }
    throw new ApiError(res.status, messageOf(res.status, parsed));
  }
  return parsed as T;
}
