import { test, expect } from '@playwright/test';
// The staff console drives the whole publish pipeline (sign-in -> MFA -> requisition -> quote ->
// rubric -> approve -> work arrangement -> pay -> publish) against the real Nest app, then the new
// role appears on the public board.

let server: { base: string; close: () => Promise<void>; staff: { email: string; secret: string }; totpCodeAt: (s: string, t: number) => string };

test.beforeAll(async () => {
  const mod = await import('./staff-server.mjs');
  server = await mod.startStaffServer(0);
});
test.afterAll(async () => {
  await server.close();
});

async function signInAndMfa(page: import('@playwright/test').Page) {
  await page.goto(`${server.base}/staff.html`, { waitUntil: 'networkidle' });
  await page.fill('#email', server.staff.email);
  await page.fill('#secret', server.staff.secret);
  await page.click('#signin-form button[type="submit"]');
  await expect(page.locator('#staff-mfa')).toBeVisible();

  await page.click('#mfa-enroll-btn');
  await expect(page.locator('#mfa-secret')).not.toHaveText('—');
  const secret = (await page.locator('#mfa-secret').textContent())!.trim();
  const code = server.totpCodeAt(secret, Math.floor(Date.now() / 1000));
  await page.fill('#mfa-code', code);
  await page.click('#mfa-form button[type="submit"]');
  await expect(page.locator('#staff-post')).toBeVisible();
}

test('a staff member signs in, completes MFA, and publishes a role that appears on the board', async ({ page }) => {
  await signInAndMfa(page);

  await page.fill('#roleTitle', 'Substation technician');
  await page.fill('#summary', 'Maintain substations across the region (fictional).');
  await page.fill('#sector', 'energy');
  // defaults cover contract, location, hours, arrangement, area, pay
  await page.click('#post-form button[type="submit"]');

  // Every pipeline step reports success and the done note links to the board.
  await expect(page.locator('#post-done')).toBeVisible({ timeout: 15000 });
  await expect(page.locator('#progress .step.bad')).toHaveCount(0);
  await expect(page.locator('#progress .step.ok')).toHaveCount(8);
  await expect(page.locator('#post-error')).toBeHidden();

  // The new role is live on the public board.
  await page.goto(`${server.base}/index.html`, { waitUntil: 'networkidle' });
  await page.fill('#keyword', 'Substation technician');
  await page.click('#filters button[type="submit"]');
  await expect(page.locator('.card', { hasText: 'Substation technician' })).toHaveCount(1);
});

test('a wrong MFA code is refused', async ({ page }) => {
  await page.goto(`${server.base}/staff.html`, { waitUntil: 'networkidle' });
  await page.fill('#email', server.staff.email);
  await page.fill('#secret', server.staff.secret);
  await page.click('#signin-form button[type="submit"]');
  await expect(page.locator('#staff-mfa')).toBeVisible();
  await page.click('#mfa-enroll-btn');
  await expect(page.locator('#mfa-secret')).not.toHaveText('—');
  await page.fill('#mfa-code', '000000');
  await page.click('#mfa-form button[type="submit"]');
  await expect(page.locator('#mfa-error')).toBeVisible();
  await expect(page.locator('#staff-post')).toBeHidden();
});
