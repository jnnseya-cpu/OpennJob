import { CanActivate, ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Actor, JNN_DEPS, PUBLIC_KEY, ROLES_KEY } from './auth';
import type { JnnDeps } from './deps';
import { forbidden } from './errors';
import { isStaffRole, type JnnRole } from './rbac';

interface GuardedRequest {
  headers: Record<string, string | string[] | undefined>;
  jnnActor?: Actor;
  jnnActorId?: string;
  jnnTenantId?: string;
}

/**
 * Global authentication + coarse RBAC gate (R32, annex §8).
 *
 * Steps, all server-side:
 *   1. Public routes pass straight through.
 *   2. Verify the bearer token with the JNN issuer (RS256, issuer "jnn-r", audience
 *      "jnn-r-api"). A legacy HS256 OpennJob token or a wrong-audience token fails here (R-T24).
 *   3. Load the session named by the token's jti; reject if missing or revoked (R32).
 *   4. Load the membership; reject unless active. Staff sessions must have cleared MFA.
 *   5. Build the Actor from the membership (tenant + role), not from the token.
 *   6. Enforce any @Roles gate.
 *
 * Failures are deliberately uniform ("not permitted") so they leak nothing about which step
 * failed (scope-safe, R-T19/R-T25).
 */
@Injectable()
export class JnnAuthGuard implements CanActivate {
  constructor(
    @Inject(JNN_DEPS) private readonly deps: JnnDeps,
    @Inject(Reflector) private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(PUBLIC_KEY, [context.getHandler(), context.getClass()]);
    if (isPublic) return true;

    const req = context.switchToHttp().getRequest<GuardedRequest>();
    const actor = await this.resolveActor(req);
    if (!actor) throw forbidden('Authentication required');

    req.jnnActor = actor;
    req.jnnActorId = actor.membershipId;
    req.jnnTenantId = actor.tenantId;

    const roles = this.reflector.getAllAndOverride<JnnRole[]>(ROLES_KEY, [context.getHandler(), context.getClass()]);
    if (roles && roles.length > 0 && !roles.includes(actor.role)) throw forbidden();
    return true;
  }

  private async resolveActor(req: GuardedRequest): Promise<Actor | null> {
    const header = req.headers.authorization ?? req.headers.Authorization;
    const raw = Array.isArray(header) ? header[0] : header;
    if (!raw || !raw.startsWith('Bearer ')) return null;
    const token = raw.slice('Bearer '.length).trim();

    let claims;
    try {
      claims = this.deps.issuer.verify(token);
    } catch {
      return null;
    }

    const session = await this.deps.repo.getSession(claims.sid);
    if (!session || session.revoked || session.subject !== claims.sub) return null;
    if (session.membershipId === null) return null; // subject-only session: not valid on protected routes

    const membership = await this.deps.repo.getMembership(session.membershipId);
    if (!membership || membership.status !== 'active') return null;
    if (isStaffRole(membership.role) && !session.mfaSatisfied) return null;

    return {
      subject: membership.subject,
      membershipId: membership.id,
      tenantId: membership.tenantId,
      role: membership.role,
      sessionId: session.id,
    };
  }
}
