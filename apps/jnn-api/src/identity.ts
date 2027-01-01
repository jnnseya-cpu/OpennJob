import { createPublicKey, generateKeyPairSync, randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';

/**
 * JNN-R identity realm (R31–R32, §14.2, §15.3).
 *
 * The shared OpennJob account is the single source of a person's identity and password.
 * JNN-R NEVER stores passwords and NEVER copies OpennJob's symmetric signing secret
 * (§14.1). Instead it mints its OWN product token:
 *   - asymmetric signing (RS256) with a rotatable key, published as a JWKS;
 *   - its own issuer ("jnn-r") and audience ("jnn-r-api"), independently enforced.
 * A legacy HS256 OpennJob token, or one for the wrong audience/issuer, is rejected (R-T24).
 *
 * Authorisation is NOT carried in the token. The token only names the shared subject and a
 * session id (jti). Role, tenant and MFA state are read server-side from the membership and
 * session stores on every request (R32). Live sign-up is disabled until a real shared issuer
 * is approved; the sandbox realm is explicitly labelled (§14.2 final paragraph).
 */
export const JNN_ISSUER = 'jnn-r';
export const JNN_AUDIENCE = 'jnn-r-api';

export interface JnnTokenClaims {
  sub: string; // shared account subject
  sid: string; // session id (jti) — used for revocation and MFA lookup
  iss: string;
  aud: string;
  iat: number;
  exp: number;
  realm: 'sandbox' | 'live';
}

export interface SigningKey {
  kid: string;
  privatePem: string;
  publicPem: string;
}

export function generateSigningKey(): SigningKey {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  return { kid: randomUUID(), privatePem: privateKey, publicPem: publicKey };
}

export interface TokenIssuerOptions {
  key: SigningKey;
  realm?: 'sandbox' | 'live';
  ttlSeconds?: number;
  now?: () => number;
}

export interface MintResult {
  token: string;
  sessionId: string;
  expiresAt: string;
}

/**
 * Mints and verifies JNN-R tokens. One issuer instance holds the active signing key; rotating
 * keys means constructing a new issuer and keeping old public keys in the JWKS for verification.
 */
export class TokenIssuer {
  private readonly key: SigningKey;
  private readonly realm: 'sandbox' | 'live';
  private readonly ttlSeconds: number;
  private readonly now: () => number;

  constructor(options: TokenIssuerOptions) {
    this.key = options.key;
    this.realm = options.realm ?? 'sandbox';
    this.ttlSeconds = options.ttlSeconds ?? 60 * 60; // 1 hour
    this.now = options.now ?? Date.now;
  }

  mint(subject: string, sessionId: string): MintResult {
    const iat = Math.floor(this.now() / 1000);
    const exp = iat + this.ttlSeconds;
    // iat/exp set explicitly in the payload so the injected clock governs them.
    const token = jwt.sign({ sub: subject, sid: sessionId, realm: this.realm, iat, exp }, this.key.privatePem, {
      algorithm: 'RS256',
      issuer: JNN_ISSUER,
      audience: JNN_AUDIENCE,
      keyid: this.key.kid,
    });
    return { token, sessionId, expiresAt: new Date(exp * 1000).toISOString() };
  }

  /** Verifies a token against THIS key only. Throws on any failure. RS256 only — HS256 is refused. */
  verify(token: string): JnnTokenClaims {
    const decoded = jwt.verify(token, this.key.publicPem, {
      algorithms: ['RS256'],
      issuer: JNN_ISSUER,
      audience: JNN_AUDIENCE,
      clockTimestamp: Math.floor(this.now() / 1000),
    });
    if (typeof decoded === 'string' || typeof decoded.sub !== 'string' || typeof decoded.sid !== 'string') {
      throw new Error('malformed token');
    }
    return decoded as unknown as JnnTokenClaims;
  }

  /** The public half as a JWKS entry, for the /.well-known JWKS endpoint. */
  jwk(): Record<string, string> {
    const key = createPublicKey(this.key.publicPem);
    const jwkObj = key.export({ format: 'jwk' }) as Record<string, string>;
    return { ...jwkObj, kid: this.key.kid, use: 'sig', alg: 'RS256' };
  }
}

/**
 * The shared account issuer as seen by JNN-R. In a real deployment this is an OIDC exchange
 * with the shared OpennJob issuer (authorization code + PKCE). Here it is a PORT with a
 * NOT-CONNECTED default: live sign-up is disabled until the real issuer is approved.
 */
export interface SharedSubject {
  subject: string; // stable issuer+subject identity
  emailVerified: boolean;
}

export interface SharedIdentityPort {
  readonly connected: boolean;
  /** Resolve a shared account from credentials. Returns null when the account is unknown or the secret is wrong. */
  authenticate(email: string, secret: string): Promise<SharedSubject | null>;
}

/** Default: no real shared issuer is connected, so no live sign-in is possible. */
export const notConnectedSharedIdentity: SharedIdentityPort = {
  connected: false,
  authenticate: () => Promise.resolve(null),
};

/** A seeded in-memory shared issuer for sandbox and tests. Holds no real credentials. */
export function sandboxSharedIdentity(seed: { email: string; secret: string; subject: string; emailVerified: boolean }[]): SharedIdentityPort {
  const byEmail = new Map(seed.map((s) => [s.email.trim().toLowerCase(), s] as const));
  return {
    connected: true,
    authenticate: (email, secret) => {
      const row = byEmail.get(email.trim().toLowerCase());
      if (!row || row.secret !== secret) return Promise.resolve(null);
      return Promise.resolve({ subject: row.subject, emailVerified: row.emailVerified });
    },
  };
}
