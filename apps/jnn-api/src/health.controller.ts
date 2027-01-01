import { Controller, Get, Inject } from '@nestjs/common';
import { JNN_DEPS, Public } from './auth';
import type { JnnDeps } from './deps';

/** Liveness and the identity realm's public keys. Both are unauthenticated. */
@Controller()
export class HealthController {
  constructor(@Inject(JNN_DEPS) private readonly deps: JnnDeps) {}

  @Public()
  @Get('health')
  health(): Record<string, string | boolean> {
    return {
      status: 'ok',
      product: 'JNN_R',
      enabled: this.deps.config.enabled,
      realm: this.deps.config.realm,
      // Always surfaced so no operator mistakes sandbox for a live product (§2, §14.2).
      liveSignupEnabled: this.deps.config.liveSignupEnabled,
      sharedIdentityConnected: this.deps.sharedIdentity.connected,
    };
  }

  @Public()
  @Get('.well-known/jwks.json')
  jwks(): { keys: Record<string, string>[] } {
    return { keys: [this.deps.issuer.jwk()] };
  }
}
