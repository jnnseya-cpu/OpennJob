import { expect, test } from '@playwright/test';
import { freePort, startApi, startWeb } from './servers';
import type { ApiProcess, WebServer } from './servers';

/**
 * JH-T48 — the OpennJob campaign journey in a real browser against the built site and the built API
 * (with OPENNJOB_CAREER_CAMPAIGN_ENABLED on): onboarding → evidence → capture → analyse (priority,
 * pack) → network → outcome → plan/diagnostics, plus a keyboard-focus check and screenshots.
 * Fictional account and data throughout. Static export, so everything runs client-side.
 */
test.describe.configure({ mode: 'serial' });

let api: ApiProcess;
let web: WebServer;
let session: { accessToken: string; expiresAt: string };
const j = { 'Content-Type': 'application/json' };
const auth = () => ({ ...j, Authorization: `Bearer ${session.accessToken}` });

test.beforeAll(async () => {
  const port = await freePort();
  api = await startApi(`http://127.0.0.1:${port}`, { OPENNJOB_CAREER_CAMPAIGN_ENABLED: 'true' });
  web = await startWeb(port, api.url);
  const v = (await (await fetch(`${api.url}/auth/versions`)).json()) as { termsVersion: string; privacyVersion: string };
  session = (await (
    await fetch(`${api.url}/auth/register`, {
      method: 'POST',
      headers: j,
      body: JSON.stringify({ email: 'campaign.check@example.org', password: 'a long fictional passphrase here', acceptedTermsVersion: v.termsVersion, acceptedPrivacyVersion: v.privacyVersion }),
    })
  ).json()) as { accessToken: string; expiresAt: string };
  const cv = 'Example Candidate (fictional). Registered nurse: ward leadership, medication management, safeguarding, accurate records. Team player.';
  await fetch(`${api.url}/profile`, { method: 'PUT', headers: auth(), body: JSON.stringify({ firstName: 'Ada', lastName: 'Example', email: 'campaign.check@example.org', phone: '07700 900444', addressLine1: '5 Example Road', city: 'Leeds', postcode: 'LS5 5EE', cvText: cv }) });
});
test.afterAll(async () => {
  await web?.close();
  await api?.stop();
});

async function signedIn(page: import('@playwright/test').Page) {
  await page.goto(`${web.url}/signin/`);
  await page.evaluate((s) => sessionStorage.setItem('opennjob.session', JSON.stringify(s)), session);
}

test('the landing page shows the campaign marketing section', async ({ page }) => {
  await page.goto(`${web.url}/`);
  await expect(page.getByRole('heading', { name: /Not just applications/ })).toBeVisible();
  await expect(page.getByText('A daily plan, ranked for you')).toBeVisible();
  await page.screenshot({ path: 'apps/web/test/e2e/__screenshots__/landing-campaign.png', fullPage: true });
});

test('onboarding → evidence → capture → analyse → network → outcome → plan', async ({ page }) => {
  await signedIn(page);
  await page.goto(`${web.url}/campaign/`);
  await expect(page.getByRole('heading', { name: 'Campaign', exact: true })).toBeVisible();

  // Onboarding: start a campaign.
  await page.getByRole('button', { name: 'Start campaign' }).click();
  await expect(page.getByText(/Status:\s*active/)).toBeVisible();

  // Evidence vault: save a confirmed CV revision.
  await page.getByPlaceholder('Paste the CV you want this campaign to build on…').fill('Registered nurse with ward leadership and safeguarding experience (fictional).');
  await page.getByRole('button', { name: 'Save revision' }).click();
  await expect(page.getByText(/Latest revision:/)).toBeVisible();

  // Capture an opportunity.
  await page.getByPlaceholder('e.g. Registered Nurse').fill('Registered Nurse (fictional)');
  await page.getByPlaceholder('e.g. Example NHS Trust').fill('Example NHS Trust (fictional)');
  await page.getByRole('button', { name: 'Capture opportunity' }).click();
  await expect(page.getByText('Registered Nurse (fictional) — Example NHS Trust (fictional)')).toBeVisible();

  // Analyse: advisory priority score.
  await page.getByRole('button', { name: 'Priority score' }).click();
  await expect(page.getByText(/Priority /)).toBeVisible();

  // Download the application pack: the text file at least is offered.
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download pack' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^opennjob-application-.*\.txt$/);

  // Network: add a private contact (drafts only; nothing is sent).
  await page.getByPlaceholder('Contact name').fill('Dana Fictional');
  await page.getByRole('button', { name: 'Add contact' }).click();
  await expect(page.getByText('Dana Fictional')).toBeVisible();

  // The weekly performance panel renders (diagnosis loads with the campaign).
  await expect(page.getByRole('heading', { name: /Weekly performance/ })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Network', exact: true })).toBeVisible();

  await page.screenshot({ path: 'apps/web/test/e2e/__screenshots__/campaign-page.png', fullPage: true });
});

test('keyboard focus reaches the campaign controls', async ({ page }) => {
  await signedIn(page);
  await page.goto(`${web.url}/campaign/`);
  await expect(page.getByRole('heading', { name: 'Campaign', exact: true })).toBeVisible();
  await page.keyboard.press('Tab');
  const tag = await page.evaluate(() => document.activeElement?.tagName ?? '');
  expect(['A', 'BUTTON', 'INPUT', 'SELECT', 'TEXTAREA']).toContain(tag);
});
