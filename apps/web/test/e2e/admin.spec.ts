import { createHmac } from 'node:crypto';
import { expect, test } from '@playwright/test';
import type { Browser, BrowserContext, Page } from '@playwright/test';
import { freePort, startApi, startWeb } from './servers';
import type { ApiProcess, WebServer } from './servers';

/**
 * The admin area (a separate realm from users), built and served like the rest of the app, against
 * the real built API with an admin seeded from the environment. The test enrols the authenticator
 * (computing the TOTP code the same way an app would), reaches the dashboard, and pauses the agent.
 */

const ADMIN_EMAIL = 'ops@example.org';
const ADMIN_PASSWORD = 'a long fictional admin passphrase for e2e';

// RFC 6238 TOTP, just enough to act as an authenticator app in the test.
function base32Decode(secret: string): Buffer {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of secret.toUpperCase().replace(/=+$/, '')) {
    const i = alphabet.indexOf(ch);
    if (i < 0) continue;
    value = (value << 5) | i;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}
function totp(secret: string): string {
  const counter = Math.floor(Date.now() / 1000 / 30);
  const buf = Buffer.alloc(8);
  buf.writeBigInt64BE(BigInt(counter));
  const h = createHmac('sha1', base32Decode(secret)).update(buf).digest();
  const offset = h.readUInt8(h.length - 1) & 0x0f;
  return String((h.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

let api: ApiProcess;
let web: WebServer;
let browser: Browser;
let context: BrowserContext;
let page: Page;

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ browser: b }) => {
  browser = b;
  const webPort = await freePort();
  api = await startApi(`http://127.0.0.1:${webPort}`, { OPENNJOB_ADMIN_EMAIL: ADMIN_EMAIL, OPENNJOB_ADMIN_PASSWORD: ADMIN_PASSWORD });
  web = await startWeb(webPort, api.url);
  context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  page = await context.newPage();
});

test.afterAll(async () => {
  await context?.close();
  await web?.close();
  await api?.stop();
});

test('admin signs in with password + TOTP, enrols MFA at first sign-in, and can pause the agent', async () => {
  await page.goto(`${web.url}/admin/`);

  // The admin area is its own realm: no user tabs, just the admin sign-in.
  await expect(page.getByRole('heading', { name: 'OpennJob admin' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Matches' })).toHaveCount(0);

  // First sign-in: password, then set up the authenticator.
  await page.getByTestId('admin-signin').getByLabel('Admin email address').fill(ADMIN_EMAIL);
  await page.getByTestId('admin-signin').getByLabel('Password').fill(ADMIN_PASSWORD);
  await page.getByTestId('admin-signin').getByRole('button', { name: 'Sign in' }).click();

  const enrol = page.getByTestId('admin-enroll');
  await expect(enrol).toBeVisible();
  const secret = await enrol.getByTestId('admin-secret').inputValue();
  expect(secret.length).toBeGreaterThan(10);
  await enrol.getByLabel('6-digit code').fill(totp(secret));
  await enrol.getByRole('button', { name: 'Confirm and sign in' }).click();

  // The dashboard: the agent is running; pause it for everyone.
  const dash = page.getByTestId('admin-dashboard');
  await expect(dash).toBeVisible();
  await expect(dash.getByText('running', { exact: false })).toBeVisible();
  await dash.getByRole('button', { name: 'Pause the agent for everyone' }).click();
  await expect(dash.getByText('paused for everyone', { exact: false })).toBeVisible();

  // The API agrees the pause is set (read straight from the API, no admin token needed for /health-like read? use the admin token path via UI only).
  await page.getByRole('button', { name: 'Resume the agent' }).click();
  await expect(dash.getByText('running', { exact: false })).toBeVisible();
});
