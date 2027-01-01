import { Module } from '@nestjs/common';
import type { DynamicModule } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { JNN_DEPS } from './auth';
import { JnnAuthGuard } from './auth.guard';
import type { JnnDeps } from './deps';
import { HealthController } from './health.controller';
import { IdentityController } from './identity.controller';
import { IdentityService } from './identity.service';
import { SafeExceptionFilter } from './logging';

/**
 * The JNN-R application module. `register(deps)` wires the injected dependency bag, the global
 * authentication guard and the safe exception filter. Later vertical slices add their own
 * controllers and services here.
 */
@Module({})
export class AppModule {
  static register(deps: JnnDeps): DynamicModule {
    return {
      module: AppModule,
      controllers: [HealthController, IdentityController],
      providers: [
        { provide: JNN_DEPS, useValue: deps },
        IdentityService,
        { provide: APP_GUARD, useClass: JnnAuthGuard },
        { provide: APP_FILTER, useFactory: () => new SafeExceptionFilter(deps.logger) },
      ],
    };
  }
}
