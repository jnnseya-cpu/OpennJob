/**
 * JNN-R runtime configuration, read from the environment.
 *
 * JNN-R ships flagged OFF and in a sandbox identity realm until a real shared issuer, comms
 * provider and AI gateway are verified and the owner decisions are made (§2 "No simulated live
 * outcomes"; §14.2 "keep JNN live signup disabled … sandbox/mock with explicit label").
 */
export interface JnnConfig {
  /** Master switch. When false the app serves only health and a clear "not enabled" notice. */
  enabled: boolean;
  /** The identity realm. 'sandbox' uses a seeded in-memory shared issuer and mints labelled tokens. */
  realm: 'sandbox' | 'live';
  /** Whether a person may sign in at all. Disabled until a real shared issuer is connected. */
  liveSignupEnabled: boolean;
  corsOrigins: string[];
  bodyLimit: string;
  tokenTtlSeconds: number;
  /** Product terms / privacy-notice versions recorded on membership provisioning (R31). */
  termsVersion: string;
  noticeVersion: string;
}

function boolEnv(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value.trim() === '') return fallback;
  return /^(1|true|yes|on)$/i.test(value.trim());
}

export function readConfig(env: NodeJS.ProcessEnv): JnnConfig {
  const realm: 'sandbox' | 'live' = env.JNN_R_REALM === 'live' ? 'live' : 'sandbox';
  return {
    enabled: boolEnv(env.JNN_R_ENABLED, false),
    realm,
    // Live sign-up is refused in the sandbox realm regardless of this flag (see startupProblems).
    liveSignupEnabled: boolEnv(env.JNN_R_LIVE_SIGNUP, false),
    corsOrigins: (env.JNN_R_CORS_ORIGINS ?? '')
      .split(',')
      .map((s) => s.trim().replace(/\/+$/, ''))
      .filter((s) => s.length > 0),
    bodyLimit: env.JNN_R_BODY_LIMIT ?? '256kb',
    tokenTtlSeconds: Number(env.JNN_R_TOKEN_TTL_SECONDS ?? '') || 60 * 60,
    termsVersion: env.JNN_R_TERMS_VERSION ?? 'jnn-terms-2027-01-01',
    noticeVersion: env.JNN_R_NOTICE_VERSION ?? 'jnn-privacy-notice-2027-01-01',
  };
}

/**
 * Reasons the app must refuse to start. The headline rule: the sandbox realm must NEVER
 * present itself as a live product. A live realm demands a real shared issuer, which the
 * sandbox does not provide — so 'live' is refused here until that work lands.
 */
export function startupProblems(config: JnnConfig): string[] {
  const problems: string[] = [];
  if (config.realm === 'live') {
    problems.push('JNN_R_REALM=live is not supported yet: no verified shared identity issuer is connected. Use the sandbox realm.');
  }
  if (config.realm === 'sandbox' && config.liveSignupEnabled) {
    problems.push('JNN_R_LIVE_SIGNUP cannot be enabled in the sandbox realm (§14.2): sandbox sign-in is always explicitly labelled.');
  }
  return problems;
}
