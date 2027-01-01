import { test, expect } from '@playwright/test';
// The seed server boots the real built DiscoveryService over an in-memory repo; the UI is served
// same-origin so its default config ({ "apiBase": "" }) reaches the public v2 endpoints. It is loaded
// with dynamic import() (a plain .mjs ESM helper) so Playwright's CJS loader does not require() it.

let server: { base: string; close: () => Promise<void> };

test.beforeAll(async () => {
  const mod = await import('./seed-server.mjs');
  server = await mod.startSeedServer(0);
});
test.afterAll(async () => {
  await server.close();
});

test('shows the live board on load and formats each card', async ({ page }) => {
  await page.goto(server.base, { waitUntil: 'networkidle' });
  await expect(page.locator('#results-count')).toHaveText('4 roles found');
  const cards = page.locator('.card');
  await expect(cards).toHaveCount(4);
  // Pay is shown in pounds with the right unit word; work arrangement tagged.
  await expect(page.locator('.card', { hasText: 'High-voltage grid engineer' }).locator('.pay')).toHaveText('£48,000–£62,000 a year');
  await expect(page.locator('.card', { hasText: 'Remote service-desk engineer' }).locator('.tag.mode-REMOTE')).toHaveText('Remote');
});

test('facet counts are live and reflect the whole board', async ({ page }) => {
  await page.goto(server.base, { waitUntil: 'networkidle' });
  await expect(page.locator('.count[data-facet="workArrangement"][data-key="ONSITE"]')).toHaveText('(2)');
  await expect(page.locator('.count[data-facet="contractType"][data-key="PERMANENT"]')).toHaveText('(3)');
});

test('filtering by contract and a Leeds radius narrows the board and shows distance', async ({ page }) => {
  await page.goto(server.base, { waitUntil: 'networkidle' });
  await page.fill('#location_token', 'GB-leeds');
  await page.selectOption('#radius_miles', '30');
  await page.check('input[name="contract_types"][value="PERMANENT"]');
  await page.click('button[type="submit"]');
  await expect(page.locator('#results')).toHaveAttribute('aria-busy', 'false');
  // The London temporary role and the base-less remote role drop out; the two Leeds permanent roles remain.
  await expect(page.locator('#results-count')).toHaveText('2 roles found');
  await expect(page.locator('.card', { hasText: 'Warehouse operative' })).toHaveCount(0);
  await expect(page.locator('.meta', { hasText: 'miles away' }).first()).toBeVisible();
});

test('selecting Remote brings in the base-less remote role by territory', async ({ page }) => {
  await page.goto(server.base, { waitUntil: 'networkidle' });
  await page.fill('#location_token', 'GB-leeds');
  await page.selectOption('#radius_miles', '30');
  await page.check('#include_remote');
  await page.check('input[name="work_arrangements"][value="REMOTE"]');
  await page.click('button[type="submit"]');
  await expect(page.locator('#results')).toHaveAttribute('aria-busy', 'false');
  await expect(page.locator('.card', { hasText: 'Remote service-desk engineer' })).toHaveCount(1);
});

test('an undisclosed-pay search surfaces the API refusal, not a silent match', async ({ page }) => {
  await page.goto(server.base, { waitUntil: 'networkidle' });
  // Drive the client to send include_undisclosed:true by patching the request once.
  await page.evaluate(() => {
    const orig = window.fetch;
    // @ts-expect-error test shim
    window.fetch = (url, init) => {
      if (typeof url === 'string' && url.includes('/public/v2/jobs/search') && init && typeof init.body === 'string') {
        const q = JSON.parse(init.body);
        q.pay = { unit: 'ANNUAL', basis: 'SALARY', currency: 'GBP', min_minor: 1, max_minor: 2, include_undisclosed: true };
        init.body = JSON.stringify(q);
      }
      return orig(url, init);
    };
  });
  await page.click('button[type="submit"]');
  await expect(page.locator('#results-error')).toBeVisible();
  await expect(page.locator('#results-error')).toContainText('undisclosed');
});
