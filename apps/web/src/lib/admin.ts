/**
 * The admin area's API client — a SEPARATE realm from the user one in api.ts. Admin tokens are
 * kept under their own sessionStorage key and never mixed with a user session: an admin is not a
 * user. The sign-in steps (login, enrol, mfa) carry their own short-lived challenge tokens in the
 * body and need no bearer; the rest send the admin access token. Nothing here is ever stored in
 * localStorage, and nothing is logged.
 */
import { ApiError, apiBase } from './api';

const ADMIN_KEY = 'opennjob.admin';

export interface AdminSession {
  accessToken: string;
  expiresAt: string;
}

export interface AdminAccount {
  id: string;
  email: string;
  mfaEnabled: boolean;
  createdAt: string;
}

export type AdminLoginResult =
  | { mfa: 'required'; challengeToken: string }
  | { mfa: 'enroll'; enrollToken: string; secret: string; otpauthUri: string };

interface FullToken {
  accessToken: string;
  expiresAt: string;
  admin: { id: string; email: string };
}

function store(): Storage | undefined {
  try {
    return typeof window === 'undefined' ? undefined : window.sessionStorage;
  } catch {
    return undefined;
  }
}

export function getAdminSession(): AdminSession | undefined {
  try {
    const raw = store()?.getItem(ADMIN_KEY);
    if (!raw) return undefined;
    const s = JSON.parse(raw) as Partial<AdminSession>;
    if (typeof s.accessToken !== 'string' || typeof s.expiresAt !== 'string') return undefined;
    if (Date.parse(s.expiresAt) <= Date.now()) {
      clearAdminSession();
      return undefined;
    }
    return { accessToken: s.accessToken, expiresAt: s.expiresAt };
  } catch {
    return undefined;
  }
}

export function setAdminSession(session: AdminSession): void {
  try {
    store()?.setItem(ADMIN_KEY, JSON.stringify(session));
  } catch {
    /* storage refused: the admin stays signed in for this page only */
  }
}

export function clearAdminSession(): void {
  try {
    store()?.removeItem(ADMIN_KEY);
  } catch {
    /* ignore */
  }
}

export function isAdminSignedIn(): boolean {
  return getAdminSession() !== undefined;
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

async function request<T>(path: string, options: { method?: 'GET' | 'POST' | 'PUT'; body?: unknown; token?: string } = {}): Promise<T> {
  const { method = 'GET', body, token } = options;
  const headers: Record<string, string> = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const base = await apiBase();
  let res: Response;
  try {
    res = await fetch(`${base}${path}`, { method, headers, credentials: 'omit', cache: 'no-store', ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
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
    if (res.status === 401 && token) clearAdminSession();
    throw new ApiError(res.status, messageOf(res.status, parsed));
  }
  return parsed as T;
}

/** The admin access token for an authenticated call, or throws if signed out. */
function authToken(): string {
  const s = getAdminSession();
  if (!s) throw new ApiError(401, 'Your admin session has ended. Sign in again.');
  return s.accessToken;
}

// ----- sign-in (no bearer; each carries its own challenge token) -----
export const adminLogin = (email: string, password: string): Promise<AdminLoginResult> => request('/admin/auth/login', { method: 'POST', body: { email, password } });
export const adminEnroll = (enrollToken: string, code: string): Promise<FullToken> => request('/admin/auth/enroll', { method: 'POST', body: { enrollToken, code } });
export const adminMfa = (challengeToken: string, code: string): Promise<FullToken> => request('/admin/auth/mfa', { method: 'POST', body: { challengeToken, code } });

// ----- admin-token calls -----
export const adminAccount = (): Promise<AdminAccount> => request('/admin/account', { token: authToken() });

export interface OperatorStatus {
  paused: boolean;
  systems: { id: string; label?: string; enabled: boolean; testOnly?: boolean }[];
}
export const operatorStatus = (): Promise<OperatorStatus> => request('/operator/status', { token: authToken() });
export const operatorPause = (paused: boolean): Promise<OperatorStatus> => request('/operator/pause', { method: 'PUT', body: { paused }, token: authToken() });
export const operatorCredit = (body: { userId: string; amountMinor: number; reference?: string }): Promise<{ balanceMinor: number; currency: string }> =>
  request('/operator/credit', { method: 'POST', body, token: authToken() });
