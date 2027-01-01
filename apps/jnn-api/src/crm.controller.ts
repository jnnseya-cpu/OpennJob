import { Body, Controller, Get, Headers, Inject, Param, Post } from '@nestjs/common';
import { Actor, CurrentActor, JNN_DEPS } from './auth';
import type { JnnDeps } from './deps';
import { expectedVersion, idempotent } from './command';
import { CrmService } from './crm.service';
import type { ClientAccount, CompanyProspect, Mandate } from './crm-types';
import {
  ZodPipe,
  createClientSchema,
  createMandateSchema,
  createProspectSchema,
  setCreditSchema,
} from './schemas';
import type { z } from 'zod';

type CreateProspectBody = z.infer<typeof createProspectSchema>;
type CreateClientBody = z.infer<typeof createClientSchema>;
type CreateMandateBody = z.infer<typeof createMandateSchema>;

/** CRM routes (R02, §9). Server derives tenant and role; the body never conveys authority. */
@Controller('api/v1/crm')
export class CrmController {
  constructor(
    @Inject(CrmService) private readonly crm: CrmService,
    @Inject(JNN_DEPS) private readonly deps: JnnDeps,
  ) {}

  @Post('prospects')
  createProspect(
    @CurrentActor() actor: Actor,
    @Headers('idempotency-key') idem: string | undefined,
    @Body(new ZodPipe(createProspectSchema)) body: CreateProspectBody,
  ): Promise<CompanyProspect> {
    return idempotent(this.deps, actor, 'POST /crm/prospects', idem, body, () =>
      this.crm.createProspect(actor, { legalName: body.legalName, knownAliases: body.knownAliases, sourceBasis: body.sourceBasis }),
    );
  }

  @Get('prospects')
  listProspects(@CurrentActor() actor: Actor): Promise<CompanyProspect[]> {
    return this.crm.listProspects(actor);
  }

  @Post('prospects/:id/verify')
  verifyProspect(@CurrentActor() actor: Actor, @Param('id') id: string, @Headers('if-match') ifMatch: string | undefined): Promise<CompanyProspect> {
    return this.crm.verifyProspect(actor, id, expectedVersion(ifMatch));
  }

  @Post('clients')
  createClient(
    @CurrentActor() actor: Actor,
    @Headers('idempotency-key') idem: string | undefined,
    @Body(new ZodPipe(createClientSchema)) body: CreateClientBody,
  ): Promise<ClientAccount> {
    return idempotent(this.deps, actor, 'POST /crm/clients', idem, body, () =>
      this.crm.createClient(actor, { legalName: body.legalName, prospectId: body.prospectId, creditStatus: body.creditStatus }),
    );
  }

  @Post('clients/:id/credit')
  setCredit(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodPipe(setCreditSchema)) body: { creditStatus: ClientAccount['creditStatus'] },
  ): Promise<ClientAccount> {
    return this.crm.setClientCredit(actor, id, body.creditStatus, expectedVersion(ifMatch));
  }

  @Post('clients/:id/mandates')
  createMandate(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Headers('idempotency-key') idem: string | undefined,
    @Body(new ZodPipe(createMandateSchema)) body: CreateMandateBody,
  ): Promise<Mandate> {
    return idempotent(this.deps, actor, 'POST /crm/clients/mandates', idem, { clientId: id, scope: body.scope }, () =>
      this.crm.createMandate(actor, { clientId: id, scope: body.scope }),
    );
  }

  @Post('mandates/:id/approve')
  approveMandate(@CurrentActor() actor: Actor, @Param('id') id: string, @Headers('if-match') ifMatch: string | undefined): Promise<Mandate> {
    return this.crm.approveMandate(actor, id, expectedVersion(ifMatch));
  }
}
