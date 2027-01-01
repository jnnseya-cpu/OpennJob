import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import {
  APPLICATION_SYSTEMS,
  noRouteReason,
  EMPTY_PASSPORT,
  EMPTY_SCREENING,
  STANDING_SCOPE_TEXT,
  STANDING_SCOPE_VERSION,
  applicationEmail,
  applicationSystemFor,
  buildFillValues,
  coverLetterFileName,
  coverLetterPdf,
  coverLetterText,
  cvPdf,
  escapeHtml,
  recruiterEmailIn,
  autoSendRecruiterEmail,
  customAnswers,
  inferPlace,
  screeningFillValues,
  screeningKey,
  screeningRefusal,
  workRightsContext,
  zonedDate,
} from '@opennjob/core';
import type { Application, ApplicationSystemSetting, ScreeningAnswers, StandingAuthorisation } from '@opennjob/core';
import { DEPS } from './deps';
import type { OpennJobDeps } from './deps';
import type { ApplicationSystemInput, AuthorisationInput, OperatorCreditInput, PauseInput, QuestionAnswerInput, QueueResultInput, ScreeningInput } from './schemas';
import { OpennJobService, withHolds } from './services';

const OPERATOR_PAUSE = 'agent.paused';
const systemKey = (id: string) => `application-system.${id}`;

/** Why the queue has nothing to hand out right now. */
export type QueueWait = 'not-authorised' | 'paused' | 'operator-paused' | 'email-unverified' | 'daily-limit' | 'empty';

const WAIT_MESSAGE: Record<QueueWait, string> = {
  'not-authorised': 'Standing authorisation is off. Nothing is sent without you.',
  paused: 'You have paused the agent.',
  'operator-paused': 'The operator has paused the agent for everyone.',
  'email-unverified': 'Verify your email address before OpennJob sends anything for you.',
  'daily-limit': "Today's limit is reached. The queue starts again at midnight (London).",
  empty: 'Nothing is ready to send.',
};

/** Hold reasons the extension may report, and the prefixes that carry a detail. */
const QUESTION_PREFIX = 'question:';

/**
 * Applying on the person's behalf (APP-2, APP-3, APP-7, APP-9, APP-10, SCR-1 to SCR-3).
 *
 * The queue runs in the person's own browser (OD-4): the extension asks for the next
 * application, fills it there, asks again for the go just before pressing submit, and
 * reports what happened. The form rules are the policy's (packages/core/src/policy.ts),
 * unchanged: a form with any sensitive field or declaration is never submitted by the
 * agent, and is held for the person instead (OD-1).
 */
@Injectable()
export class ApplyingService {
  constructor(
    @Inject(DEPS) private readonly deps: OpennJobDeps,
    @Inject(OpennJobService) private readonly service: OpennJobService,
  ) {}

  private now(): string {
    return this.deps.clock().toISOString();
  }

  private async emit(userId: string, type: string, payload: Record<string, unknown>): Promise<void> {
    await this.deps.eventBus.publish({ id: this.deps.newId(), type, userId, occurredAt: this.now(), payload });
  }

  // ----- standing authorisation and pauses --------------------------------------------

  private async authorisationOf(userId: string): Promise<StandingAuthorisation> {
    return (await this.deps.repository.getAuthorisation(userId)) ?? { enabled: false, scopeVersion: STANDING_SCOPE_VERSION, paused: false };
  }

  async getAuthorisation(userId: string) {
    const a = await this.authorisationOf(userId);
    // Consent to an earlier wording is not consent to this one.
    const current = a.enabled && a.scopeVersion === STANDING_SCOPE_VERSION;
    return { ...a, enabled: current, scope: { version: STANDING_SCOPE_VERSION, text: STANDING_SCOPE_TEXT } };
  }

  /** APP-2: explicit and dated to turn on, to the current wording; one call to turn off. */
  async setAuthorisation(userId: string, input: AuthorisationInput) {
    const before = await this.authorisationOf(userId);
    const at = this.now();
    let next: StandingAuthorisation;
    if (input.enabled) {
      if (input.scopeVersion !== STANDING_SCOPE_VERSION) {
        throw new BadRequestException({ statusCode: 400, error: 'Bad Request', message: 'Turning on standing authorisation needs agreement to the current wording', scope: { version: STANDING_SCOPE_VERSION, text: STANDING_SCOPE_TEXT } });
      }
      next = { enabled: true, scopeVersion: STANDING_SCOPE_VERSION, consentAt: at, paused: before.paused };
    } else {
      next = { ...before, enabled: false, revokedAt: at };
    }
    await this.deps.repository.saveAuthorisation(userId, next);
    await this.emit(userId, input.enabled ? 'agent.authorised' : 'agent.authorisation_revoked', { scopeVersion: next.scopeVersion });
    return this.getAuthorisation(userId);
  }

  /** APP-10: the person's pause. */
  async setPause(userId: string, input: PauseInput) {
    const before = await this.authorisationOf(userId);
    await this.deps.repository.saveAuthorisation(userId, { ...before, paused: input.paused });
    await this.emit(userId, input.paused ? 'agent.paused' : 'agent.resumed', {});
    return this.getAuthorisation(userId);
  }

  /** APP-10: the operator's pause, for everyone. */
  async setOperatorPause(input: PauseInput) {
    await this.deps.repository.setPlatformSetting(OPERATOR_PAUSE, { paused: input.paused, at: this.now() });
    return this.operatorStatus();
  }

  private async operatorPaused(): Promise<boolean> {
    return (await this.deps.repository.getPlatformSetting<{ paused: boolean }>(OPERATOR_PAUSE))?.paused === true;
  }

  /**
   * Operator-only: add credit to a person's balance (a negative amount corrects a mistake). This
   * is how credit is added while no payment gateway is connected. The amount is a financial
   * counter, not personal data; `reference` is a short code only.
   */
  async grantCredit(input: OperatorCreditInput) {
    if (!(await this.deps.repository.getUserById(input.userId))) throw new NotFoundException('No such account');
    const currency = (input.currency ?? this.deps.config.rateCard?.currency ?? 'GBP').toUpperCase();
    const entry = {
      id: this.deps.newId(),
      userId: input.userId,
      kind: (input.amountMinor >= 0 ? 'grant' : 'adjustment') as 'grant' | 'adjustment',
      amountMinor: input.amountMinor,
      currency,
      reference: input.reference ?? 'operator',
      at: this.now(),
    };
    await this.deps.repository.appendCreditEntry(entry);
    await this.emit(input.userId, 'billing.credit_granted', { amountMinor: input.amountMinor, currency, kind: entry.kind });
    return { balanceMinor: await this.deps.repository.creditBalanceMinor(input.userId), currency };
  }

  // ----- application systems (APP-9) --------------------------------------------------

  private async systemSetting(id: string): Promise<ApplicationSystemSetting> {
    return (await this.deps.repository.getPlatformSetting<ApplicationSystemSetting>(systemKey(id))) ?? { enabled: false };
  }

  async systems() {
    return Promise.all(APPLICATION_SYSTEMS.filter((s) => !(s.testOnly && this.deps.config.production)).map(async (s) => ({ id: s.id, label: s.label, ...(await this.systemSetting(s.id)) })));
  }

  /** Enabling needs the evidence: the terms check and one supervised real submission. */
  async setSystem(id: string, input: ApplicationSystemInput) {
    const system = APPLICATION_SYSTEMS.find((s) => s.id === id);
    if (!system) throw new NotFoundException(`Application system ${id} not found`);
    if (system.testOnly && this.deps.config.production) throw new ForbiddenException('This application system exists for the tests only');
    if (input.enabled && (!input.termsCheckedAt || !input.supervisedSubmissionAt)) {
      throw new BadRequestException('Enabling an application system needs termsCheckedAt and supervisedSubmissionAt');
    }
    const setting: ApplicationSystemSetting = { enabled: input.enabled, ...(input.termsCheckedAt ? { termsCheckedAt: input.termsCheckedAt } : {}), ...(input.supervisedSubmissionAt ? { supervisedSubmissionAt: input.supervisedSubmissionAt } : {}), ...(input.note ? { note: input.note } : {}), ...(input.extraHosts?.length ? { extraHosts: [...new Set(input.extraHosts)] } : {}) };
    await this.deps.repository.setPlatformSetting(systemKey(id), setting);
    return { id, label: system.label, ...setting };
  }

  async operatorStatus() {
    return { paused: await this.operatorPaused(), systems: await this.systems() };
  }

  private async extraHosts(): Promise<Record<string, string[]>> {
    const extra: Record<string, string[]> = {};
    for (const s of APPLICATION_SYSTEMS) {
      const hosts = (await this.systemSetting(s.id)).extraHosts;
      if (hosts?.length) extra[s.id] = hosts;
    }
    return extra;
  }

  private async systemEnabledFor(url: string): Promise<boolean> {
    const system = applicationSystemFor(url, await this.extraHosts());
    if (!system || (system.testOnly && this.deps.config.production)) return false;
    return (await this.systemSetting(system.id)).enabled;
  }

  // ----- the queue (APP-3) ------------------------------------------------------------

  /** The first reason nothing may be sent for this person now, or undefined. */
  private async blocked(userId: string): Promise<{ wait: QueueWait; resetsAt?: string } | undefined> {
    const a = await this.getAuthorisation(userId);
    if (!a.enabled) return { wait: 'not-authorised' };
    // ACC-2: nothing is submitted for an account whose e-mail address is not verified.
    if (!(await this.deps.repository.getUserById(userId))?.emailVerifiedAt) return { wait: 'email-unverified' };
    if (await this.operatorPaused()) return { wait: 'operator-paused' };
    if (a.paused) return { wait: 'paused' };
    const limit = await this.service.dailyLimit(userId);
    if (limit.remaining <= 0) return { wait: 'daily-limit', resetsAt: limit.resetsAt };
    return undefined;
  }

  private static queueable(a: Application): boolean {
    return a.mode === 'auto' && (a.status === 'draft' || a.status === 'confirmed') && !(a.holdReasons?.length) && !(a.traceFailures?.length) && a.attemptedAt === undefined;
  }

  /**
   * Once the person's recorded outcomes have raised the automatic bar toward their target
   * interview rate, only applications at or above it go out on their own; the rest stay as drafts
   * the person can still send. Until then (no target, or still learning) nothing is filtered here:
   * the agent's own threshold already chose what it prepared.
   */
  private async raisedBar(userId: string): Promise<number> {
    const { bar, base } = await this.service.automaticBar(userId);
    return bar > base ? bar : 0;
  }

  private async ready(userId: string): Promise<{ ready: Application[]; systemOff: number }> {
    const ready: Application[] = [];
    let systemOff = 0;
    const bar = await this.raisedBar(userId);
    for (const a of await this.deps.repository.listApplications(userId)) {
      if (!ApplyingService.queueable(a) || a.score < bar) continue;
      if (await this.systemEnabledFor(a.applyUrl)) ready.push(a);
      else systemOff += 1;
    }
    ready.sort(await this.service.automaticOrder(userId));
    return { ready, systemOff };
  }

  /**
   * "Nothing is ready to send", and why: the open applications on an application system that is
   * switched on, which the queue skipped, each with the reason in plain words.
   */
  private async emptyMessage(userId: string): Promise<string> {
    const why: string[] = [];
    for (const a of await this.deps.repository.listApplications(userId)) {
      if (a.attemptedAt !== undefined || !['draft', 'needs_you', 'confirmed'].includes(a.status)) continue;
      if (!(await this.systemEnabledFor(a.applyUrl))) continue;
      const name = `${a.jobTitle} (${a.employer})`;
      if (a.mode !== 'auto') why.push(`${name} was prepared in ${a.mode === 'review' ? 'Review all' : 'Hybrid'} mode: choose Auto at the top of OpennJob and press Run agent`);
      else if (a.traceFailures?.length || a.holdReasons?.includes('trace-check')) why.push(`${name} waits for you: a sentence in its documents could not be matched to your CV. Open it on the Tracker, read it, and press Approve`);
      else if (a.holdReasons?.includes('email-unverified')) why.push(`${name} names a recruiter's e-mail OpennJob could not confirm belongs to the employer, so it was not sent automatically. Open it on the Tracker and send it yourself if the address is right`);
      else if (a.holdReasons?.length) why.push(`${name} waits for you (${a.holdReasons.join(', ')}). Open it on the Tracker`);
      else why.push(`${name} is under your automatic bar of ${await this.raisedBar(userId)}%`);
    }
    return why.length ? `${WAIT_MESSAGE.empty} ${why.slice(0, 3).join('. ')}.` : `${WAIT_MESSAGE.empty} No application has a page on Workday or SuccessFactors yet.`;
  }

  /**
   * How each application that would go out on its own actually can: 'email' (the advert names a
   * recruiter's address), 'form' (its application system is enabled, through the extension's queue),
   * or 'none' (no automatic route: the person applies on the site). The Tracker shows only the first
   * two as going out automatically.
   */
  async routes(userId: string): Promise<Record<string, 'email' | 'form' | 'none'>> {
    return (await this.routesWithReasons(userId)).routes;
  }

  /** The routes, and for each application with none, why (a job board's page, an aggregator link, a system not switched on...). */
  async routesWithReasons(userId: string): Promise<{ routes: Record<string, 'email' | 'form' | 'none'>; reasons: Record<string, string> }> {
    const bar = await this.raisedBar(userId);
    const extra = await this.extraHosts();
    const routes: Record<string, 'email' | 'form' | 'none'> = {};
    const reasons: Record<string, string> = {};
    for (const a of await this.deps.repository.listApplications(userId)) {
      if (!ApplyingService.queueable(a) || a.score < bar) continue;
      const job = await this.deps.repository.getJob(a.jobId);
      routes[a.id] = job && recruiterEmailIn(job.description) ? 'email' : (await this.systemEnabledFor(a.applyUrl)) ? 'form' : 'none';
      if (routes[a.id] === 'none') reasons[a.id] = noRouteReason(a.applyUrl, extra);
    }
    return { routes, reasons };
  }

  async status(userId: string) {
    // Read-only and independent of each other: asked at once rather than one after another.
    const [all, { ready, systemOff }, block, authorisation, operatorPaused, dailyLimit, systems, routes] = await Promise.all([
      this.deps.repository.listApplications(userId),
      this.ready(userId),
      this.blocked(userId),
      this.getAuthorisation(userId),
      this.operatorPaused(),
      this.service.dailyLimit(userId),
      this.systems(),
      this.routesWithReasons(userId),
    ]);
    return {
      authorisation,
      operatorPaused,
      dailyLimit,
      queue: { ready: ready.length, waitingForSystem: systemOff, needsYou: all.filter((a) => a.status === 'needs_you').length },
      ...(block ? { wait: block.wait, message: WAIT_MESSAGE[block.wait], ...(block.resetsAt ? { resetsAt: block.resetsAt } : {}) } : {}),
      systems: systems.map((s) => ({ id: s.id, label: s.label, enabled: s.enabled })),
      routes: routes.routes,
      routeReasons: routes.reasons,
    };
  }

  /**
   * Applications by e-mail, under standing authorisation (wording od5-email): for every queued
   * auto-mode application whose advert gives a recruiter's e-mail address, the tailored CV (as a
   * PDF) and the statement are e-mailed there in the person's name, with replies to their own
   * address. The same checks as the queue come first and are made again before each message:
   * authorisation, verified address, pauses, the daily limit. Each application is claimed once,
   * so a message is never sent twice. A message the mail server did not accept is held for the
   * person, never retried. No form is involved, so no declaration is answered.
   */
  async sendByEmail(userId: string): Promise<{ sent: number; failed: number; wait?: QueueWait }> {
    const sender = this.deps.emailSender;
    let sent = 0;
    let failed = 0;
    if (!sender?.live) return { sent, failed };
    const first = await this.blocked(userId);
    if (first) return { sent, failed, wait: first.wait };
    const bar = await this.raisedBar(userId);
    const candidates = (await this.deps.repository.listApplications(userId)).filter((a) => ApplyingService.queueable(a) && a.score >= bar).sort(await this.service.automaticOrder(userId));
    for (const candidate of candidates) {
      const block = await this.blocked(userId);
      if (block) return { sent, failed, wait: block.wait };
      const job = await this.deps.repository.getJob(candidate.jobId);
      if (!job) continue;
      const to = autoSendRecruiterEmail(job);
      if (!to) {
        // An address was in the advert but could not be corroborated as the employer's own (a scraped
        // advert's body is attacker-influenceable). Rather than auto-send the person's CV and contact
        // details to an unverified destination, hold it: they send it by hand in review/hybrid.
        if (recruiterEmailIn(job.description)) {
          const held = await this.deps.repository.getApplication(userId, candidate.id);
          if (held && ApplyingService.queueable(held) && !held.holdReasons?.includes('email-unverified')) {
            await this.deps.repository.updateApplication(withHolds(held, ['email-unverified']));
            await this.emit(userId, 'application.needs_you', { applicationId: held.id, reasons: 1 });
          }
        }
        continue;
      }
      // Read again just before sending: the person may have edited, paused or approved it meanwhile.
      const application = await this.deps.repository.getApplication(userId, candidate.id);
      if (!application || !ApplyingService.queueable(application)) continue;
      if (!(await this.deps.repository.claimOnce(`submit:${userId}:${application.id}`, this.now()))) continue;
      const attempted: Application = { ...application, automatic: true, attemptedAt: this.now() };
      await this.deps.repository.updateApplication(attempted);
      await this.emit(userId, 'agent.submitting', { applicationId: application.id, channel: 'email' });

      const profile = await this.service.getProfile(userId);
      const message = applicationEmail(job, profile, application.statement);
      const outcome = await sender.send({
        to,
        subject: message.subject,
        text: message.text,
        html: `<pre style="font-family:inherit;white-space:pre-wrap">${escapeHtml(message.text)}</pre>`,
        fromName: `${profile.firstName} ${profile.lastName}`.trim(),
        replyTo: profile.email,
        attachments: [
          { filename: message.cvFileName, content: cvPdf(application.tailoredCv || profile.cvText), contentType: 'application/pdf' },
          { filename: coverLetterFileName(profile), content: coverLetterPdf(coverLetterText(application.statement, profile, job, this.deps.clock())), contentType: 'application/pdf' },
        ],
      });
      if (outcome === 'sent') {
        await this.service.recordSubmission(
          attempted,
          { pageUrl: `mailto:${to}`, confirmationText: `E-mailed to ${to}: accepted by the mail server for delivery. Replies go to your own e-mail address.`, documentsSha256: {} },
          true,
        );
        sent += 1;
      } else {
        await this.deps.repository.updateApplication(withHolds(attempted, ['email-not-sent']));
        await this.emit(userId, 'application.needs_you', { applicationId: application.id, reasons: 1 });
        failed += 1;
      }
    }
    return { sent, failed };
  }

  /** The next application for the extension to work on, with everything it may fill. */
  async next(userId: string) {
    const block = await this.blocked(userId);
    if (block) return { wait: block.wait, message: WAIT_MESSAGE[block.wait], ...(block.resetsAt ? { resetsAt: block.resetsAt } : {}) };
    const [application] = (await this.ready(userId)).ready;
    if (!application) return { wait: 'empty' as const, message: await this.emptyMessage(userId) };
    const profile = await this.service.getProfile(userId);
    const passport = (await this.deps.repository.getPassport(userId)) ?? EMPTY_PASSPORT;
    const screening = (await this.deps.repository.getScreeningAnswers(userId)) ?? EMPTY_SCREENING;
    // The job's country, for right to work and sponsorship from the person's own record (OD-5).
    const job = await this.deps.repository.getJob(application.jobId);
    const jobCountry = job?.country ?? inferPlace(job?.location).country;
    const today = zonedDate(this.deps.clock());
    const workRights = workRightsContext(passport, jobCountry, today);
    return {
      application: { id: application.id, jobTitle: application.jobTitle, employer: application.employer, applyUrl: application.applyUrl, score: application.score },
      values: { ...buildFillValues(profile, passport, application.statement, { ...(jobCountry ? { jobCountry } : {}), today }), ...screeningFillValues(screening) },
      custom: customAnswers(screening),
      ...(workRights ? { workRights } : {}),
      // OD-6: the declarations the person answered once (convictions, conflict of interest, certify
      // and consent, equality "Prefer not to say"), filled from their own answers.
      ...(screening.declarations ? { declarations: screening.declarations } : {}),
      // The tailored CV, attached as a PDF to a field that asks for a CV (the extension's files.ts).
      cv: { fileName: applicationEmail(job ?? { title: application.jobTitle, employer: application.employer, description: '' }, profile, '').cvFileName, text: application.tailoredCv || profile.cvText },
      // The cover letter (the statement as a letter), attached to a field that asks for one.
      coverLetter: { fileName: coverLetterFileName(profile), text: coverLetterText(application.statement, profile, { title: application.jobTitle, employer: application.employer }, this.deps.clock()) },
    };
  }

  /**
   * Asked immediately before pressing submit. Everything is checked again, so revoking,
   * pausing (by the person or the operator) or reaching the limit stops a submission
   * that was already being filled (T-09, T-22). The go is given once per application.
   */
  async go(userId: string, id: string) {
    const application = await this.service.getApplication(userId, id);
    const block = await this.blocked(userId);
    if (block) return { go: false, reason: block.wait, message: WAIT_MESSAGE[block.wait] };
    if (!ApplyingService.queueable(application)) return { go: false, reason: 'not-queued', message: 'This application is not waiting in the queue.' };
    if (!(await this.systemEnabledFor(application.applyUrl))) return { go: false, reason: 'system-not-enabled', message: 'This application system has not been enabled.' };
    if (!(await this.deps.repository.claimOnce(`submit:${userId}:${id}`, this.now()))) return { go: false, reason: 'already-attempted', message: 'This application was already attempted.' };
    await this.deps.repository.updateApplication({ ...application, automatic: true, attemptedAt: this.now() });
    await this.emit(userId, 'agent.submitting', { applicationId: id });
    return { go: true };
  }

  /** What happened on the page. "submitted" needs the go first and a receipt (APP-7, T-11). */
  async result(userId: string, id: string, input: QueueResultInput) {
    const application = await this.service.getApplication(userId, id);
    if (application.status === 'submitted') throw new ConflictException('Application has already been submitted');
    if (input.outcome === 'held') {
      const updated = withHolds(application, input.reasons);
      await this.deps.repository.updateApplication(updated);
      await this.emit(userId, 'application.needs_you', { applicationId: id, reasons: input.reasons.length });
      return updated;
    }
    if (application.automatic !== true || application.attemptedAt === undefined) throw new ConflictException('The agent did not have the go for this application');
    if (input.outcome === 'uncertain') {
      const updated: Application = { ...application, status: 'uncertain' };
      await this.deps.repository.updateApplication(updated);
      await this.emit(userId, 'application.uncertain', { applicationId: id });
      return updated;
    }
    return this.service.recordSubmission(application, input.receipt, true);
  }

  // ----- screening answers (SCR-1 to SCR-3) -------------------------------------------

  async getScreening(userId: string): Promise<ScreeningAnswers> {
    return (await this.deps.repository.getScreeningAnswers(userId)) ?? { custom: {} };
  }

  async saveScreening(userId: string, input: ScreeningInput): Promise<ScreeningAnswers> {
    const refused = Object.keys(input.custom).map((q) => ({ q, why: screeningRefusal(q) })).filter((r) => r.why);
    if (refused.length > 0) {
      throw new BadRequestException({ statusCode: 400, error: 'Bad Request', message: 'Declarations and other sensitive questions are not stored', issues: refused.map((r) => ({ path: `custom.${r.q}`, message: r.why })) });
    }
    const answers = JSON.parse(JSON.stringify(input)) as ScreeningAnswers;
    await this.deps.repository.saveScreeningAnswers(userId, answers);
    await this.emit(userId, 'screening.saved', { custom: Object.keys(answers.custom).length });
    return answers;
  }

  /**
   * SCR-2: the person answers a question that held an application. The answer is saved
   * for next time and the hold for that question is lifted.
   */
  async answerQuestion(userId: string, id: string, input: QuestionAnswerInput): Promise<Application> {
    const application = await this.service.getApplication(userId, id);
    const why = screeningRefusal(input.question);
    if (why) throw new BadRequestException(why);
    const screening = await this.getScreening(userId);
    await this.deps.repository.saveScreeningAnswers(userId, { ...screening, custom: { ...screening.custom, [input.question]: input.answer } });
    const key = screeningKey(input.question);
    const updated = withHolds(application, [], (h) => h.startsWith(QUESTION_PREFIX) && screeningKey(h.slice(QUESTION_PREFIX.length)) === key);
    await this.deps.repository.updateApplication(updated);
    await this.emit(userId, 'screening.saved', { custom: Object.keys(screening.custom).length + 1 });
    return updated;
  }
}
