import { Module } from '@nestjs/common';
import type { DynamicModule } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { JNN_DEPS } from './auth';
import { JnnAuthGuard } from './auth.guard';
import type { JnnDeps } from './deps';
import { HealthController } from './health.controller';
import { IdentityController } from './identity.controller';
import { IdentityService } from './identity.service';
import { CrmController } from './crm.controller';
import { CrmService } from './crm.service';
import { RequisitionController } from './requisition.controller';
import { RequisitionService } from './requisition.service';
import { RubricService } from './rubric.service';
import { JobsController } from './jobs.controller';
import { JobService } from './job.service';
import { PublicController } from './public.controller';
import { MyController } from './my.controller';
import { ApplicationService } from './application.service';
import { StudioController } from './studio.controller';
import { StudioService } from './studio.service';
import { AssessmentDeliveryService } from './assessment-delivery.service';
import { MarkingService } from './marking.service';
import { ReviewController } from './review.controller';
import { AssessmentService } from './assessment.service';
import { ReviewService } from './review.service';
import { InterviewService } from './interview.service';
import { PlacementController } from './placement.controller';
import { OfferService } from './offer.service';
import { PlacementService } from './placement.service';
import { ReportingService } from './reporting.service';
import { CommsController } from './comms.controller';
import { CommsService } from './comms.service';
import { PrivacyService } from './privacy.service';
import { LocalController } from './local.controller';
import { LocalService } from './local.service';
import { IntegrityController } from './integrity.controller';
import { IntegrityService } from './integrity.service';
import { PermanentController } from './permanent.controller';
import { PermanentService } from './permanent.service';
import { DiscoveryController } from './discovery.controller';
import { DiscoveryService } from './discovery.service';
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
      controllers: [
        HealthController,
        IdentityController,
        CrmController,
        RequisitionController,
        JobsController,
        PublicController,
        MyController,
        StudioController,
        ReviewController,
        PlacementController,
        CommsController,
        LocalController,
        IntegrityController,
        PermanentController,
        DiscoveryController,
      ],
      providers: [
        { provide: JNN_DEPS, useValue: deps },
        IdentityService,
        CrmService,
        RequisitionService,
        RubricService,
        JobService,
        ApplicationService,
        StudioService,
        AssessmentDeliveryService,
        MarkingService,
        AssessmentService,
        ReviewService,
        InterviewService,
        OfferService,
        PlacementService,
        ReportingService,
        CommsService,
        PrivacyService,
        LocalService,
        IntegrityService,
        PermanentService,
        DiscoveryService,
        { provide: APP_GUARD, useClass: JnnAuthGuard },
        { provide: APP_FILTER, useFactory: () => new SafeExceptionFilter(deps.logger) },
      ],
    };
  }
}
