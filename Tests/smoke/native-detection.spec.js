import { expect, test } from '@playwright/test';
import { installNightshift } from './theme-helper.js';

// Deterministic fixtures for the native-dark decision layer. Every case runs the
// shipped content scripts in WebKit, with website access already granted and no
// user-level site override, so only the detector can decide.
const url = 'https://nightshift-detection.example/';

async function serve(page, html) {
  await page.route(url, (route) => route.fulfill({ contentType: 'text/html', body: html }));
  await page.goto(url);
}

const lightPage = `<!doctype html><html><head><style>
  html, body { margin: 0; height: 100%; background: #ffffff; color: #111111; }
</style></head><body><main><h1>Light article</h1><p>Ordinary light page.</p></main></body></html>`;

const declaredDarkPage = `<!doctype html><html class="dark"><head><style>
  html, body { margin: 0; height: 100%; background: #101214; color: #f2f2f2; }
</style></head><body><main><h1>Site dark theme</h1><p>Declared with a theme class.</p></main></body></html>`;

const metaDarkPage = `<!doctype html><html><head>
  <meta name="color-scheme" content="dark">
  <style>html, body { margin: 0; height: 100%; background: #0b0b0b; color: #eeeeee; }</style>
</head><body><main><h1>Declared dark</h1></main></body></html>`;

const mixedPage = `<!doctype html><html><head><style>
  html, body { margin: 0; height: 100%; background: #ffffff; color: #111111; }
  header { height: 56px; background: #17181c; color: #ffffff; }
  main { padding: 24px; }
</style></head><body><header>Dark chrome</header><main><h1>Light article</h1><p>Body content stays light.</p></main></body></html>`;

for (const fixture of [
  { name: 'an ordinary light page receives the dynamic theme', html: lightPage, active: true },
  { name: 'a theme class on the root leaves the site theme alone', html: declaredDarkPage, active: false },
  { name: 'a dark color-scheme declaration leaves the site theme alone', html: metaDarkPage, active: false },
  { name: 'dark chrome around a light article still receives the theme', html: mixedPage, active: true },
]) {
  test(fixture.name, async ({ page }) => {
    await serve(page, fixture.html);
    await installNightshift(page, { settings: { enabledSites: [] } });
    const html = page.locator('html');
    if (fixture.active) await expect(html).toHaveAttribute('data-nightshift-active', '');
    else await expect(html).not.toHaveAttribute('data-nightshift-active', '');
    // Images and layout are untouched either way; the detector only decides
    // whether the engine runs.
    await expect(html).toHaveCSS('filter', 'none');
  });
}

test('switching the site theme at runtime follows the page without flapping', async ({ page }) => {
  await serve(page, lightPage);
  await installNightshift(page, { settings: { enabledSites: [] } });
  const html = page.locator('html');
  await expect(html).toHaveAttribute('data-nightshift-active', '');

  await page.evaluate(() => {
    document.documentElement.classList.add('dark');
    document.documentElement.style.background = '#101214';
    document.body.style.background = '#101214';
  });
  await expect(html).not.toHaveAttribute('data-nightshift-active', '');

  // A second, no-op marker change must not bring the theme back.
  await page.evaluate(() => document.documentElement.classList.add('night-theme'));
  await page.waitForTimeout(900);
  await expect(html).not.toHaveAttribute('data-nightshift-active', '');

  await page.evaluate(() => {
    document.documentElement.classList.remove('dark', 'night-theme');
    document.documentElement.style.background = '';
    document.body.style.background = '';
  });
  await expect(html).toHaveAttribute('data-nightshift-active', '');
});
