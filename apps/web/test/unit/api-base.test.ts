import { describe, expect, it } from 'vitest';
import { safeApiBase } from '../../src/lib/api';

/**
 * The API address the web app will send the access token to. It is read from a deploy-time file
 * (/opennjob-config.json) that the app otherwise trusts, so safeApiBase is the gate: it must accept
 * the real deployment shapes and reject anything that could send the token to the wrong origin.
 */
describe('safeApiBase: which API addresses the web app will trust', () => {
  it('accepts a same-origin relative path (the usual production deployment)', () => {
    // Regression: "/api" is how opennjob.com is deployed (reverse-proxied same-origin). It must be
    // returned as-is; rejecting it sent the site to the 127.0.0.1 fallback and broke sign-in.
    expect(safeApiBase('/api')).toBe('/api');
    expect(safeApiBase('/api/')).toBe('/api'); // trailing slash trimmed
    expect(safeApiBase('  /api  ')).toBe('/api'); // surrounding space trimmed
    expect(safeApiBase('/v1/backend')).toBe('/v1/backend');
  });

  it('accepts an absolute https address, and http only for localhost', () => {
    expect(safeApiBase('https://api.example.org')).toBe('https://api.example.org');
    expect(safeApiBase('https://api.example.org/')).toBe('https://api.example.org');
    expect(safeApiBase('http://127.0.0.1:3000')).toBe('http://127.0.0.1:3000');
    expect(safeApiBase('http://localhost:3000')).toBe('http://localhost:3000');
  });

  it('rejects anything that could send the token to another or an insecure origin', () => {
    expect(safeApiBase('//evil.example/api')).toBeUndefined(); // protocol-relative: another origin
    expect(safeApiBase('http://evil.example')).toBeUndefined(); // cleartext to a remote host
    expect(safeApiBase('https://')).toBeUndefined();
    expect(safeApiBase('ftp://example.org')).toBeUndefined();
    expect(safeApiBase('javascript:alert(1)')).toBeUndefined();
    expect(safeApiBase('not a url')).toBeUndefined();
    expect(safeApiBase('')).toBeUndefined();
  });
});
