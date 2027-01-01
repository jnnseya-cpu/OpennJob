import { test, expect } from '@playwright/test';
// Boots the real Nest app + static UI same-origin (dynamic import of a plain .mjs helper, so
// Playwright's CJS loader does not require() it).

let server: { base: string; close: () => Promise<void>; tenantId: string; account: { email: string; secret: string } };

test.beforeAll(async () => {
  const mod = await import('./account-server.mjs');
  server = await mod.startAccountServer(0);
});
test.afterAll(async () => {
  await server.close();
});

async function signIn(page: import('@playwright/test').Page) {
  await page.goto(`${server.base}/account.html`, { waitUntil: 'networkidle' });
  await page.fill('#email', server.account.email);
  await page.fill('#secret', server.account.secret);
  await page.fill('#tenantId', server.tenantId);
  await page.click('#signin-form button[type="submit"]');
  await expect(page.locator('#account-panel')).toBeVisible();
}

test('a candidate signs in, saves a job from search, and sees it on the account page', async ({ page }) => {
  // Save a job from the search page after signing in.
  await signIn(page);
  await page.goto(`${server.base}/index.html`, { waitUntil: 'networkidle' });
  await expect(page.locator('#account-link')).toHaveText('My account');
  const card = page.locator('.card', { hasText: 'Payroll analyst' });
  await expect(card).toHaveCount(1);
  await card.locator('.save-btn').click();
  await expect(card.locator('.save-btn')).toHaveText('Saved');

  // It shows on the account page and can be removed.
  await page.goto(`${server.base}/account.html`, { waitUntil: 'networkidle' });
  await expect(page.locator('#saved-jobs .row', { hasText: 'job_demo' })).toHaveCount(1);
  await page.locator('#saved-jobs .row', { hasText: 'job_demo' }).locator('button').click();
  await expect(page.locator('#saved-jobs-empty')).toBeVisible();
});

test('saves a search, creates an alert on it, and unsubscribes', async ({ page }) => {
  await signIn(page);
  // Save a search from the search page.
  await page.goto(`${server.base}/index.html`, { waitUntil: 'networkidle' });
  await page.check('input[name="work_arrangements"][value="HYBRID"]');
  await page.click('button[type="submit"]');
  await expect(page.locator('#results')).toHaveAttribute('aria-busy', 'false');
  await page.click('#save-search-btn');
  await expect(page.locator('#save-search-note')).toContainText('Saved');

  // Create an alert on it from the account page.
  await page.goto(`${server.base}/account.html`, { waitUntil: 'networkidle' });
  await expect(page.locator('#saved-searches .row')).toHaveCount(1);
  await page.selectOption('#alert-frequency', 'WEEKLY');
  await page.click('#alert-form button[type="submit"]');
  await expect(page.locator('#alert-note')).toHaveText('Alert created.');
  const alertRow = page.locator('#alerts .row');
  await expect(alertRow).toHaveCount(1);
  await expect(alertRow).toContainText('weekly');

  // Unsubscribe (one-use public token); the row flips to unsubscribed.
  await alertRow.locator('button', { hasText: 'Unsubscribe' }).click();
  await expect(page.locator('#alerts .row .tag', { hasText: 'unsubscribed' })).toHaveCount(1);
});

test('a wrong password is refused without revealing whether the account exists', async ({ page }) => {
  await page.goto(`${server.base}/account.html`, { waitUntil: 'networkidle' });
  await page.fill('#email', server.account.email);
  await page.fill('#secret', 'not-the-password');
  await page.fill('#tenantId', server.tenantId);
  await page.click('#signin-form button[type="submit"]');
  await expect(page.locator('#signin-error')).toBeVisible();
  await expect(page.locator('#account-panel')).toBeHidden();
});
