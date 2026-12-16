import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { installNightshift } from './theme-helper.js';
import { PNG } from 'pngjs';

function pixels(buffer) {
  const image = PNG.sync.read(buffer);
  // WebKit rounds element screenshot bounds to device pixels. Exclude the
  // two-pixel edge that can contain surrounding page background.
  const interior = new PNG({ width: image.width - 4, height: image.height - 4 });
  PNG.bitblt(image, interior, 2, 2, interior.width, interior.height, 0, 0);
  return interior.data;
}

const fixtureURL = 'https://nightshift-fixture.example/';
test.beforeEach(async ({ page }) => {
  await page.route(`${fixtureURL}**`, async (route) => {
    const request = new URL(route.request().url()).pathname.slice(1);
    const file = ['photo.svg', 'styles/photos.css'].includes(request) ? request : 'image-preservation.html';
    await route.fulfill({
      contentType: file.endsWith('.svg') ? 'image/svg+xml' : file.endsWith('.css') ? 'text/css' : 'text/html',
      body: await readFile(new URL(`fixtures/${file}`, import.meta.url)),
    });
  });
  await page.goto(fixtureURL);
  await page.waitForFunction(() => document.querySelector('#image').complete);
});

test('photos keep their rendered pixels while interface colors darken and restore', async ({ page }, testInfo) => {
  const ids = ['css-photo', 'inline-photo', 'variable-photo', 'pseudo-photo', 'image', 'canvas', 'external-photo'];
  const before = await Promise.all(ids.map(id => page.locator(`#${id}`).screenshot()));
  const originalSurface = await page.locator('#light-surface').evaluate(el => getComputedStyle(el).backgroundColor);
  await installNightshift(page);
  await expect(page.locator('html')).toHaveAttribute('data-nightshift-active', '');
  await expect(page.locator('#light-surface')).not.toHaveCSS('background-color', originalSurface);
  await expect(page.locator('html')).toHaveCSS('filter', 'none');
  await expect(page.locator('#site-effect')).toHaveCSS('filter', 'brightness(0.8)');
  await expect(page.locator('#external-photo')).toHaveCSS('background-image', `url("${fixtureURL}photo.svg")`);
  for (let i = 0; i < ids.length; i++) {
    await expect(page.locator(`#${ids[i]}`)).toHaveCSS('filter', 'none');
    const after = await page.locator(`#${ids[i]}`).screenshot();
    await testInfo.attach(`${ids[i]}-before`, { body: before[i], contentType: 'image/png' });
    await testInfo.attach(`${ids[i]}-after`, { body: after, contentType: 'image/png' });
    expect(pixels(after).equals(pixels(before[i])), `${ids[i]} pixels changed`).toBe(true);
  }
  expect(await page.evaluate(() => window.chrome.runtime.sendMessage === window.originalNightshiftTestTransport)).toBe(true);
  expect(await page.evaluate(() => CSSStyleSheet.prototype.insertRule === window.originalNightshiftInsertRule)).toBe(true);
  await page.click('#add-content');
  await expect(page.locator('#dynamic .panel')).not.toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(page.locator('#dynamic .panel')).not.toHaveCSS('color', 'rgb(17, 17, 17)');
  await page.evaluate(() => window.setNightshiftTestMode('light'));
  await expect(page.locator('html')).not.toHaveAttribute('data-nightshift-active', '');
  await expect(page.locator('#light-surface')).toHaveCSS('background-color', originalSurface);
  await expect(page.locator('#dynamic .panel')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  for (let i = 0; i < ids.length; i++) expect(pixels(await page.locator(`#${ids[i]}`).screenshot()).equals(pixels(before[i]))).toBe(true);
  await page.evaluate(() => window.setNightshiftTestMode('dark'));
  await expect(page.locator('#light-surface')).not.toHaveCSS('background-color', originalSurface);
});

test('Baidu search box solid white gradients are recolored while photos stay untouched', async ({ page }) => {
  const url = 'https://www.baidu.com/';
  await page.route(url, (route) => route.fulfill({
    contentType: 'text/html',
    body: `<!doctype html><html><head><style>
      html, body { margin: 0; height: 100%; background: #fff; color: #222; }
      #chat-input-main { position: relative; width: 800px; height: 100px; }
      #chat-input-main .chat-input-wrapper {
        position: relative; z-index: 3; height: 100px; border: 1.5px solid transparent; border-radius: 19px;
        background: linear-gradient(white, white) padding-box, transparent border-box;
        background-origin: border-box; background-clip: padding-box, border-box;
      }
      #chat-input-main .chat-input-wrapper-border {
        position: absolute; inset: 0; z-index: 1; border: 1.5px solid transparent; border-radius: 19px;
        background: linear-gradient(white, white) padding-box, linear-gradient(160deg, #3377fe, #4c6fff, #8370ff, #ba59ff) border-box;
        background-origin: border-box; background-clip: padding-box, border-box;
      }
      #chat-input-main .chat-input-textarea {
        display: block; width: 100%; height: 100px; border: 0; background: #fff; color: #222;
      }
    </style></head><body>
      <div id="chat-input-main">
        <div class="chat-input-wrapper-border"></div>
        <div class="chat-input-wrapper"><textarea class="chat-input-textarea">搜索</textarea></div>
      </div>
    </body></html>`,
  }));
  await page.goto(url);
  await installNightshift(page);
  await expect(page.locator('html')).toHaveAttribute('data-nightshift-active', '');
  await expect(page.locator('#chat-input-main .chat-input-wrapper')).toHaveCSS(
    'background-image', 'linear-gradient(rgb(32, 33, 36), rgb(32, 33, 36))',
  );
  await expect(page.locator('#chat-input-main .chat-input-wrapper-border')).toHaveCSS(
    'background-image',
    'linear-gradient(rgb(32, 33, 36), rgb(32, 33, 36)), linear-gradient(160deg, rgb(51, 119, 254), rgb(76, 111, 255), rgb(131, 112, 255), rgb(186, 89, 255))',
  );
  await expect(page.locator('html')).toHaveCSS('filter', 'none');

  // Baidu re-declares its theme while painting, which drops Nightshift's own
  // marker for a frame. The box must not snap back to white in that gap, or it
  // strobes black/white several times a second.
  await page.evaluate(() => {
    document.documentElement.removeAttribute('data-nightshift-active');
    document.documentElement.setAttribute('data-darkreader-scheme', 'dark');
  });
  await expect(page.locator('#chat-input-main .chat-input-wrapper')).toHaveCSS(
    'background-image', 'linear-gradient(rgb(32, 33, 36), rgb(32, 33, 36))',
  );
});
