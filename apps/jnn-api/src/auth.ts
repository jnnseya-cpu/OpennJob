import { SetMetadata, createParamDecorator } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import type { JnnRole } from './rbac';

/** The DI token under which the injected JnnDeps bag is provided to Nest. */
export const JNN_DEPS = 'JNN_DEPS';

/**
 * The authenticated actor, assembled server-side from the verified session and the stored
 * membership — NEVER from self-reported token claims (R32). Tenant and role come from the
 * membership; the token only proved the subject and named the session.
 */
export interface Actor {
  subject: string;
  membershipId: string;
  tenantId: string;
  role: JnnRole;
  sessionId: string;
}

/** Marks a route as not requiring authentication (health, JWKS, sign-in, public job board/apply). */
export const PUBLIC_KEY = 'jnn:public';
export const Public = (): MethodDecorator & ClassDecorator => SetMetadata(PUBLIC_KEY, true);

/** Restricts a route to the given roles (coarse gate; ABAC still applies in the service). */
export const ROLES_KEY = 'jnn:roles';
export const Roles = (...roles: JnnRole[]): MethodDecorator & ClassDecorator => SetMetadata(ROLES_KEY, roles);

interface RequestWithActor {
  jnnActor?: Actor;
}

/** Injects the current Actor into a controller method parameter. */
export const CurrentActor = createParamDecorator((_data: unknown, ctx: ExecutionContext): Actor => {
  const req = ctx.switchToHttp().getRequest<RequestWithActor>();
  if (!req.jnnActor) throw new Error('no actor on request (route not guarded?)');
  return req.jnnActor;
});
