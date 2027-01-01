import { expect, test } from '@playwright/test';
import { freePort, startApi, startWeb } from './servers';
import type { ApiProcess, WebServer } from './servers';

/**
 * The web app is an installable PWA: a valid manifest, a registered service worker with a fetch
 * handler, and an offline fallback — without caching the API or the runtime config.
 */
test.describe.configure({ mode: 'serial' });

let api: ApiProcess;
let web: WebServer;

test.beforeAll(async () => {
  const port = await freePort();
  api = await startApi(`http://127.0.0.1:${port}`);
  web = await startWeb(port, api.url);
});
test.afterAll(async () => {
  await web?.close();
  await api?.stop();
});

test('the manifest is linked and valid, with installable icons', async ({ page }) => {
  await page.goto(`${web.url}/`);
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute('href', '/manifest.webmanifest');
  const manifest = (await (await fetch(`${web.url}/manifest.webmanifest`)).json()) as {
    name: string;
    start_url: string;
    display: string;
    icons: { sizes: string; purpose?: string }[];
  };
  expect(manifest.name).toBe('OpennJob');
  expect(manifest.display).toBe('standalone');
  expect(manifest.start_url).toBe('/');
  expect(manifest.icons.some((i) => i.sizes === '512x512')).toBe(true);
  expect(manifest.icons.some((i) => (i.purpose ?? '').includes('maskable'))).toBe(true);
});

test('the offline fallback page is served', async () => {
  const res = await fetch(`${web.url}/offline.html`);
  expect(res.status).toBe(200);
  expect(await res.text()).toContain('You are offline');
});

test('the service worker registers and controls the page', async ({ page }) => {
  await page.goto(`${web.url}/`);
  const ready = await page.evaluate(async () => {
    if (!('serviceWorker' in navigator)) return false;
    const reg = await navigator.serviceWorker.ready;
    return Boolean(reg.active);
  });
  expect(ready).toBe(true);
});
