import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { EmailTakenError, SYSTEM_USER_ID } from '@opennjob/core';
import type { Employer, EmployerPackage } from '@opennjob/core';
import {
  EMPLOYER_LISTING_DAYS,
  EMPLOYER_PACKAGES,
  FREE_POST_REFERENCE,
  employerPackage,
  grossMinor,
  hasClaimedFreePost,
  paidEmployerPackage,
  postBalanceOf,
  vatMinor,
} from '@opennjob/core';
import { hashPassword, passwordProblems, passwordVersion, signEmployerToken, verifyEmployerToken, verifyPassword } from './auth';
import { DEPS } from './deps';
import type { OpennJobDeps } from './deps';
import { OpennJobService } from './services';
import type { EmployerBuyPackageInput, EmployerLoginInput, EmployerPostJobInput, EmployerRegisterInput, EmployerVerifyEmailInput } from './employer.schemas';

/** How long an e-mail verification link lives. */
const VERIFY_TTL_SECONDS = 24 * 60 * 60;
const CURRENCY = 'GBP';

/** What the API says about an employer account. Never the password hash. */
function publicEmployer(e: Employer) {
  return { id: e.id, email: e.email, companyName: e.companyName, createdAt: e.createdAt, emailVerified: e.emailVerified };
}

/**
 * The employer-accounts realm: employers register, confirm their e-mail, buy job-posting packages
 * and post jobs to the board within the post credits they hold. A SEPARATE identity from candidates
 * and admins (its own token audience). Holds no candidate personal data. The whole feature is gated
 * by OPENNJOB_EMPLOYER_ACCOUNTS_ENABLED; every method first asserts it is on, so the routes are dark
 * when the flag is off.
 */
@Injectable()
export class EmployerService {
  private dummyHash: Promise<string> | undefined;

  constructor(
    @Inject(DEPS) private readonly deps: OpennJobDeps,
    @Inject(OpennJobService) private readonly jobs: OpennJobService,
  ) {}

  private assertEnabled(): void {
    if (!this.deps.config.employerAccountsEnabled) throw new NotFoundException('Employer accounts are not enabled.');
  }

  private now(): string {
    return this.deps.clock().toISOString();
  }

  private get secret(): string {
    const s = this.deps.config.jwtSecret;
    if (!s) throw new UnauthorizedException('OPENNJOB_JWT_SECRET is not configured on the server');
    return s;
  }

  private token(employer: Employer) {
    return signEmployerToken('access', employer.id, this.secret, this.deps.config.jwtTtlSeconds, this.deps.clock(), passwordVersion(employer.passwordHash));
  }

  /** Spends about the same time as a real check when no such employer exists (no account enumeration). */
  private async equalizeTiming(password: string): Promise<void> {
    this.dummyHash ??= hashPassword('opennjob-unused-timing-value', this.deps.config.bcryptRounds);
    await verifyPassword(password, await this.dummyHash);
  }

  private async sendVerification(employer: Employer): Promise<string | undefined> {
    const verify = signEmployerToken('verify-email', employer.id, this.secret, VERIFY_TTL_SECONDS, this.deps.clock(), passwordVersion(employer.passwordHash));
    const base = this.deps.config.brand?.appUrl;
    const link = base ? `${base.replace(/\/+$/, '')}/employers/verify-email/?token=${verify.accessToken}` : undefined;
    const sender = this.deps.emailSender;
    if (sender) {
      const body = link ? `Confirm your employer e-mail address:\n\n${link}` : `Your employer confirmation code:\n\n${verify.accessToken}\n\nEnter it on the employer verify page.`;
      await sender.send({ to: employer.email, subject: `${this.deps.config.brand?.name ?? 'OpennJob'}: confirm your employer e-mail`, text: body, html: `<p>${link ? `Confirm your employer e-mail address:</p><p><a href="${link}">${link}</a>` : `Your employer confirmation code:</p><p style="font-family:monospace">${verify.accessToken}</p>`}</p>` });
    }
    // When no e-mail could be sent (no sender configured), hand the token back so the address can
    // still be confirmed. A real deployment always has a sender, so this is a development fallback.
    return sender ? undefined : verify.accessToken;
  }

  async register(input: EmployerRegisterInput) {
    this.assertEnabled();
    const { termsVersion, privacyVersion } = this.deps.config;
    if (input.acceptedTermsVersion !== termsVersion || input.acceptedPrivacyVersion !== privacyVersion) {
      throw new BadRequestException({ statusCode: 400, error: 'Bad Request', message: 'Registration needs acceptance of the current terms and privacy notice', current: { termsVersion, privacyVersion } });
    }
    const problems = passwordProblems(input.password, input.email);
    if (problems.length > 0) {
      throw new BadRequestException({ statusCode: 400, error: 'Bad Request', message: 'Validation failed', issues: problems.map((message) => ({ path: 'password', message })) });
    }
    const employer: Employer = {
      id: this.deps.newId(),
      email: input.email,
      passwordHash: await hashPassword(input.password, this.deps.config.bcryptRounds),
      companyName: input.companyName,
      createdAt: this.now(),
      emailVerified: false,
    };
    try {
      await this.deps.repository.createEmployer(employer);
    } catch (err) {
      if (err instanceof EmailTakenError) throw new ConflictException('An employer account with this email address already exists');
      throw err;
    }
    await this.emit('employer.account.registered', { employerId: employer.id });
    const verifyToken = await this.sendVerification(employer);
    return { employer: publicEmployer(employer), ...this.token(employer), ...(verifyToken ? { verifyToken } : {}) };
  }

  async login(input: EmployerLoginInput) {
    this.assertEnabled();
    const employer = await this.deps.repository.getEmployerByEmail(input.email.trim().toLowerCase());
    if (!employer) {
      await this.equalizeTiming(input.password);
      throw new UnauthorizedException('Incorrect email address or password');
    }
    if (!(await verifyPassword(input.password, employer.passwordHash))) {
      throw new UnauthorizedException('Incorrect email address or password');
    }
    return { employer: publicEmployer(employer), ...this.token(employer) };
  }

  async verifyEmail(input: EmployerVerifyEmailInput) {
    this.assertEnabled();
    const check = verifyEmployerToken('verify-email', input.token, this.secret, this.deps.clock());
    if (!check.ok) throw new BadRequestException('This confirmation link is invalid or has expired.');
    const employer = await this.deps.repository.getEmployerById(check.employerId);
    if (!employer) throw new BadRequestException('This confirmation link is invalid or has expired.');
    if (check.pwv !== passwordVersion(employer.passwordHash)) throw new BadRequestException('This confirmation link is invalid or has expired.');
    if (!employer.emailVerified) {
      await this.deps.repository.setEmployerEmailVerified(employer.id, true);
      await this.emit('employer.account.email_verified', { employerId: employer.id });
    }
    return { ok: true as const };
  }

  /** The public package list, each with its net price, any configured VAT and the gross total. */
  packages() {
    const vat = this.deps.config.employerVatPercent;
    return {
      currency: CURRENCY,
      vatPercent: vat,
      listingDays: EMPLOYER_LISTING_DAYS,
      packages: EMPLOYER_PACKAGES.map((p) => this.priced(p)),
    };
  }

  private priced(p: EmployerPackage) {
    const vat = this.deps.config.employerVatPercent;
    return { id: p.id, label: p.label, posts: p.posts, blurb: p.blurb, netMinor: p.priceMinor, vatMinor: vatMinor(p.priceMinor, vat), grossMinor: grossMinor(p.priceMinor, vat) };
  }

  /** The signed-in employer's dashboard: balance, ledger, posts (with the job), and packages. */
  async me(employerId: string) {
    this.assertEnabled();
    const employer = await this.deps.repository.getEmployerById(employerId);
    if (!employer) throw new UnauthorizedException('Missing or invalid bearer token');
    const [entries, postsRaw] = await Promise.all([
      this.deps.repository.listEmployerPostEntries(employerId, 100),
      this.deps.repository.listEmployerJobPosts(employerId),
    ]);
    const posts = await Promise.all(
      postsRaw.map(async (p) => {
        const job = await this.deps.repository.getJob(p.jobId);
        return {
          id: p.id,
          jobId: p.jobId,
          postedAt: p.postedAt,
          expiresAt: p.expiresAt,
          live: p.expiresAt > this.now(),
          ...(job ? { title: job.title, location: job.location, url: job.url } : {}),
        };
      }),
    );
    return {
      employer: publicEmployer(employer),
      balance: postBalanceOf(entries),
      freePostAvailable: !hasClaimedFreePost(entries),
      entries,
      posts,
      payments: { available: Boolean(this.deps.employerPayments), ...(this.deps.employerPayments ? { provider: this.deps.employerPayments.provider } : {}) },
      ...this.packages(),
    };
  }

  /** Grant the one-time free introductory post, if not already claimed. */
  async claimFreePost(employerId: string) {
    this.assertEnabled();
    const employer = await this.requireVerified(employerId);
    const entries = await this.deps.repository.listEmployerPostEntries(employerId);
    if (hasClaimedFreePost(entries)) throw new ConflictException('The free post has already been claimed.');
    const pkg = employerPackage('free');
    await this.deps.repository.appendEmployerPostEntry({ id: this.deps.newId(), employerId: employer.id, kind: 'grant', posts: pkg?.posts ?? 1, reference: FREE_POST_REFERENCE, at: this.now() });
    await this.emit('employer.free_post.granted', { employerId: employer.id });
    return { ok: true as const, balance: postBalanceOf(await this.deps.repository.listEmployerPostEntries(employerId)) };
  }

  /** Begin buying a package: opens a Stripe checkout for the package price plus any configured VAT. */
  async buyPackage(employerId: string, input: EmployerBuyPackageInput) {
    this.assertEnabled();
    const employer = await this.requireVerified(employerId);
    const pkg = paidEmployerPackage(input.packageId);
    if (!pkg) throw new BadRequestException('Unknown package.');
    if (!this.deps.employerPayments) {
      return { available: false as const, message: 'Paying for a package is not available yet. Ask the operator to add credits for now.' };
    }
    const amountMinor = grossMinor(pkg.priceMinor, this.deps.config.employerVatPercent);
    const started = await this.deps.employerPayments.beginEmployerPackage({
      employerId: employer.id,
      packageId: pkg.id,
      posts: pkg.posts,
      amountMinor,
      currency: CURRENCY,
      label: `OpennJob employer package: ${pkg.label} (${pkg.posts} job ${pkg.posts === 1 ? 'post' : 'posts'})`,
    });
    await this.emit('employer.package.checkout_started', { employerId: employer.id, packageId: pkg.id, posts: pkg.posts });
    return { available: true as const, provider: this.deps.employerPayments.provider, ...started };
  }

  /** Post a job to the board, spending one post credit. Requires a verified e-mail and a balance. */
  async postJob(employerId: string, input: EmployerPostJobInput) {
    this.assertEnabled();
    const employer = await this.requireVerified(employerId);
    const balance = await this.deps.repository.employerPostBalance(employerId);
    if (balance < 1) throw new ForbiddenException('You have no job-post credits. Buy a package or claim your free post first.');
    // Build and store the job under the employer's own company name (never taken from the body).
    const job = await this.jobs.postEmployerJob({ ...input, employer: employer.companyName });
    const at = this.now();
    const expiresAt = new Date(this.deps.clock().getTime() + EMPLOYER_LISTING_DAYS * 24 * 60 * 60 * 1000).toISOString();
    await this.deps.repository.appendEmployerPostEntry({ id: this.deps.newId(), employerId: employer.id, kind: 'post', posts: -1, reference: job.id, at });
    await this.deps.repository.saveEmployerJobPost({ id: this.deps.newId(), employerId: employer.id, jobId: job.id, postedAt: at, expiresAt });
    await this.emit('employer.job.posted_by_account', { employerId: employer.id, jobId: job.id });
    return { job, balance: await this.deps.repository.employerPostBalance(employerId), expiresAt };
  }

  /**
   * Settle an employer-package webhook (called from the shared Stripe webhook route). Verifies the
   * signature in the gateway; a settled purchase adds a `purchase` ledger line for the employer,
   * keyed on the gateway event id so a replayed webhook credits only once. Not an employer-package
   * event, or no gateway configured: acknowledged without crediting.
   */
  async confirmGatewayWebhook(payload: { rawBody: string; signature: string }) {
    if (!this.deps.config.employerAccountsEnabled || !this.deps.employerPayments) return { ok: true as const, credited: false as const };
    let result;
    try {
      result = await this.deps.employerPayments.confirmEmployerPackage({ payload });
    } catch {
      throw new BadRequestException('Webhook could not be verified.');
    }
    if (!result.credited) return { ok: true as const, credited: false as const };
    const existing = await this.deps.repository.findEmployerPostEntryByReference(result.employerId, result.reference);
    if (existing) return { ok: true as const, credited: false as const, duplicate: true as const };
    await this.deps.repository.appendEmployerPostEntry({ id: this.deps.newId(), employerId: result.employerId, kind: 'purchase', posts: result.posts, reference: result.reference, at: this.now() });
    await this.emit('employer.package.settled', { employerId: result.employerId, packageId: result.packageId, posts: result.posts });
    return { ok: true as const, credited: true as const };
  }

  private async requireVerified(employerId: string): Promise<Employer> {
    const employer = await this.deps.repository.getEmployerById(employerId);
    if (!employer) throw new UnauthorizedException('Missing or invalid bearer token');
    if (!employer.emailVerified) throw new ForbiddenException('Confirm your e-mail address before posting or buying.');
    return employer;
  }

  /** Employer events belong to no candidate: they carry the system user id and an employer id in the payload. */
  private async emit(type: string, payload: Record<string, unknown>): Promise<void> {
    await this.deps.eventBus.publish({ id: this.deps.newId(), type, userId: SYSTEM_USER_ID, occurredAt: this.now(), payload });
  }
}
