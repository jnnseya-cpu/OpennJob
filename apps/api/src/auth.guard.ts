import { createHash, timingSafeEqual } from 'node:crypto';
import { HttpException, Inject, Injectable, SetMetadata, UnauthorizedException, createParamDecorator } from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { passwordVersion, verifyAccessToken, verifyAdminToken, verifyEmployerToken } from './auth';
import type { Admin, Employer } from '@opennjob/core';
import type { Limiter } from './auth';
import { DEPS } from './deps';
import type { OpennJobDeps } from './deps';

const IS_PUBLIC = 'opennjob:public';
/** Marks a route as needing no access token: /health, /auth/register, /auth/login, /auth/versions. */
export const Public = () => SetMetadata(IS_PUBLIC, true);

const IS_EMPLOYER = 'opennjob:employer';
/**
 * Marks a route as the employer's: it takes OPENNJOB_EMPLOYER_KEY as its bearer token
 * instead of a user's access token. An employer never holds a candidate's token, and a
 * candidate's token does not open employer routes.
 */
export const EmployerRoute = () => SetMetadata(IS_EMPLOYER, true);

const IS_EMPLOYER_ACCOUNT = 'opennjob:employer-account';
/**
 * A route of the employer-accounts realm: opened only by a full employer access token (its own
 * audience), issued after the employer signed in. No user or admin token opens it, and an
 * employer token opens no user, admin or operator route — the audiences differ. Distinct from
 * @EmployerRoute() (the shared-key POST /employer/jobs for operators).
 */
export const EmployerAccount = () => SetMetadata(IS_EMPLOYER_ACCOUNT, true);

const IS_OPERATOR = 'opennjob:operator';
/**
 * Opened by OPENNJOB_OPERATOR_KEY, or by a signed-in admin's token (a human admin manages the
 * platform through their own account). No user token opens it, and the operator key opens no user route.
 */
export const OperatorRoute = () => SetMetadata(IS_OPERATOR, true);

const IS_ADMIN = 'opennjob:admin';
/**
 * An admin-account route: opened only by a full admin access token (its own audience), issued
 * after the admin signed in with password and MFA. A user token never opens it, and an admin
 * token never opens a user route — the audiences differ.
 */
export const AdminRoute = () => SetMetadata(IS_ADMIN, true);

interface AuthedRequest {
  headers: Record<string, string | string[] | undefined>;
  ip?: string;
  body?: unknown;
  opennjobUserId?: string;
  opennjobAdminId?: string;
  opennjobEmployerId?: string;
}

/**
 * The authenticated user's id, as put on the request by AccessTokenGuard. This is the
 * ONLY source of a user id in the controllers: no route reads one from a body, a query
 * or a path.
 */
export const CurrentUser = createParamDecorator((_data: unknown, context: ExecutionContext): string => {
  const id = context.switchToHttp().getRequest<AuthedRequest>().opennjobUserId;
  if (!id) throw new UnauthorizedException('Missing or invalid bearer token');
  return id;
});

/** The authenticated admin's id, as put on the request by AccessTokenGuard for an @AdminRoute(). */
export const CurrentAdmin = createParamDecorator((_data: unknown, context: ExecutionContext): string => {
  const id = context.switchToHttp().getRequest<AuthedRequest>().opennjobAdminId;
  if (!id) throw new UnauthorizedException('Missing or invalid bearer token');
  return id;
});

/** The authenticated employer's id, put on the request by AccessTokenGuard for an @EmployerAccount(). */
export const CurrentEmployer = createParamDecorator((_data: unknown, context: ExecutionContext): string => {
  const id = context.switchToHttp().getRequest<AuthedRequest>().opennjobEmployerId;
  if (!id) throw new UnauthorizedException('Missing or invalid bearer token');
  return id;
});

const digest = (s: string) => createHash('sha256').update(s, 'utf8').digest();

function bearer(request: AuthedRequest): string | undefined {
  const header = request.headers.authorization;
  const match = typeof header === 'string' ? /^Bearer\s+(.+)$/i.exec(header.trim()) : null;
  return match ? (match[1] as string) : undefined;
}

/**
 * Global guard. Every route needs a signed, unexpired access token whose account still
 * exists, unless it is marked @Public() or @EmployerRoute(). Fails closed when no signing
 * secret is configured.
 */
@Injectable()
export class AccessTokenGuard implements CanActivate {
  constructor(
    @Inject(DEPS) private readonly deps: OpennJobDeps,
    @Inject(Reflector) private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;
    const request = context.switchToHttp().getRequest<AuthedRequest>();
    const token = bearer(request);

    if (this.reflector.getAllAndOverride<boolean>(IS_EMPLOYER, targets) === true) {
      const expected = this.deps.config.employerKey ?? '';
      if (!expected) throw new UnauthorizedException('OPENNJOB_EMPLOYER_KEY is not configured on the server');
      if (!token || !timingSafeEqual(digest(token), digest(expected))) throw new UnauthorizedException('Missing or invalid bearer token');
      return true;
    }

    if (this.reflector.getAllAndOverride<boolean>(IS_EMPLOYER_ACCOUNT, targets) === true) {
      const employer = await this.authedEmployer(token);
      if (!employer) throw new UnauthorizedException('Missing or invalid bearer token');
      request.opennjobEmployerId = employer.id;
      return true;
    }

    if (this.reflector.getAllAndOverride<boolean>(IS_ADMIN, targets) === true) {
      const admin = await this.authedAdmin(token);
      if (!admin) throw new UnauthorizedException('Missing or invalid bearer token');
      request.opennjobAdminId = admin.id;
      return true;
    }

    if (this.reflector.getAllAndOverride<boolean>(IS_OPERATOR, targets) === true) {
      // A signed-in admin manages the platform through their own account; the shared operator key
      // still works for machine callers.
      const admin = await this.authedAdmin(token);
      if (admin) {
        request.opennjobAdminId = admin.id;
        return true;
      }
      const expected = this.deps.config.operatorKey ?? '';
      if (!expected) throw new UnauthorizedException('OPENNJOB_OPERATOR_KEY is not configured on the server');
      if (!token || !timingSafeEqual(digest(token), digest(expected))) throw new UnauthorizedException('Missing or invalid bearer token');
      return true;
    }

    const secret = this.deps.config.jwtSecret;
    if (!secret) throw new UnauthorizedException('OPENNJOB_JWT_SECRET is not configured on the server');
    if (!token) throw new UnauthorizedException('Missing or invalid bearer token');
    const check = verifyAccessToken(token, secret, this.deps.clock());
    if (!check.ok) {
      // `code` lets the extension tell "sign in again" from "this was never a token".
      throw new UnauthorizedException({ statusCode: 401, error: 'Unauthorized', message: check.reason === 'expired' ? 'Access token has expired' : 'Missing or invalid bearer token', code: check.reason === 'expired' ? 'token_expired' : 'token_invalid' });
    }
    // A deleted account's tokens stop working at once, not when they expire.
    const user = await this.deps.repository.getUserById(check.userId);
    if (!user) throw new UnauthorizedException({ statusCode: 401, error: 'Unauthorized', message: 'Missing or invalid bearer token', code: 'token_invalid' });
    // A token issued before the password was last changed no longer works (ACC-3).
    // A token without the claim was not issued by this API's sign-in and is refused.
    if (check.pwv !== passwordVersion(user.passwordHash)) {
      throw new UnauthorizedException({ statusCode: 401, error: 'Unauthorized', message: 'Missing or invalid bearer token', code: 'token_invalid' });
    }
    request.opennjobUserId = user.id;
    return true;
  }

  /**
   * Resolves a bearer token to a signed-in admin, or undefined. A full admin token only
   * (its own audience), whose admin still exists, whose MFA is enabled, and whose password
   * has not changed since the token was issued.
   */
  private async authedAdmin(token: string | undefined): Promise<Admin | undefined> {
    const secret = this.deps.config.jwtSecret;
    if (!token || !secret) return undefined;
    const check = verifyAdminToken('access', token, secret, this.deps.clock());
    if (!check.ok) return undefined;
    const admin = await this.deps.repository.getAdminById(check.adminId);
    if (!admin || !admin.mfaEnabled) return undefined;
    if (check.pwv !== passwordVersion(admin.passwordHash)) return undefined;
    return admin;
  }

  /**
   * Resolves a bearer token to a signed-in employer, or undefined. A full employer access token
   * only (its own audience), whose employer still exists and whose password has not changed since
   * the token was issued. Returns undefined when the employer-accounts feature is off.
   */
  private async authedEmployer(token: string | undefined): Promise<Employer | undefined> {
    if (!this.deps.config.employerAccountsEnabled) return undefined;
    const secret = this.deps.config.jwtSecret;
    if (!token || !secret) return undefined;
    const check = verifyEmployerToken('access', token, secret, this.deps.clock());
    if (!check.ok) return undefined;
    const employer = await this.deps.repository.getEmployerById(check.employerId);
    if (!employer) return undefined;
    if (check.pwv !== passwordVersion(employer.passwordHash)) return undefined;
    return employer;
  }
}

export const AUTH_RATE_LIMITER = Symbol('OPENNJOB_AUTH_RATE_LIMITER');

/**
 * Rate limit for /auth/*. Counts attempts per client address, so one address cannot hammer many
 * accounts. When the body names an e-mail address it also counts that account from that client
 * address, and that account from everywhere with a limit ACCOUNT_WIDE_FACTOR times higher: many
 * addresses cannot hammer one account, and someone guessing at an account from their own machine
 * does not lock its owner out on theirs. Replies 429 with Retry-After.
 */
export const ACCOUNT_WIDE_FACTOR = 10;

@Injectable()
export class AuthRateLimitGuard implements CanActivate {
  constructor(
    @Inject(AUTH_RATE_LIMITER) private readonly limiter: Limiter,
    @Inject(DEPS) private readonly deps: OpennJobDeps,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const http = context.switchToHttp();
    const request = http.getRequest<AuthedRequest>();
    const ip = request.ip ?? 'unknown';
    const checks: [string, number | undefined][] = [[`ip:${ip}`, undefined]];
    const email = (request.body as { email?: unknown } | undefined)?.email;
    if (typeof email === 'string' && email.length <= 254) {
      const account = email.trim().toLowerCase();
      checks.push([`email-ip:${account}|${ip}`, undefined], [`email:${account}`, this.deps.config.authRateLimitMax * ACCOUNT_WIDE_FACTOR]);
    }
    const results = await Promise.all(checks.map(([k, max]) => this.limiter.take(k, max)));
    const blocked = results.filter((r) => !r.allowed);
    if (blocked.length > 0) {
      const retryAfter = Math.max(...blocked.map((r) => r.retryAfterSeconds));
      http.getResponse<{ setHeader(name: string, value: string): void }>().setHeader('Retry-After', String(retryAfter));
      throw new HttpException({ statusCode: 429, error: 'Too Many Requests', message: 'Too many attempts. Try again later.', retryAfterSeconds: retryAfter }, 429);
    }
    return true;
  }
}
