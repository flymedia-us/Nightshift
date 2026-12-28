import { expect, test } from '@playwright/test';
import { installNightshift } from './theme-helper.js';
import { PNG } from 'pngjs';

// QQ Mail renders its login QR inside an iframe whose panel paints the white
// padding around the code with var(--bg_top_light, #fff). Dark Reader darkens
// that surface, so the QR loses the white quiet zone its PNG relies on and
// phone scanners no longer recognize it. Keep the frame white while the rest
// of the page still darkens.
test('QQ Mail login QR keeps its white quiet zone in dark mode', async ({ page }) => {
  const url = 'https://graph.qq.com/connect/?appid=102013353';
  await page.route(url, (route) => route.fulfill({
    contentType: 'text/html',
    body: `<!doctype html><html><head><style>
      :root { --bg_top_light: #fff; --text_primary: rgba(0, 0, 0, .9); }
      html, body { margin: 0; background: #fff; color: var(--text_primary); }
      .scan-login-panel { width: 240px; padding: 20px; background: var(--bg_top_light, #fff); }
      .scan-login-panel__qrcode {
        box-sizing: border-box; width: 200px; height: 200px; padding: 8px;
        border: .5px solid rgba(0, 0, 0, .1); border-radius: 10px; overflow: hidden;
        background: var(--bg_top_light, #fff);
      }
      .plain-qrcode { width: 100% !important; height: 100% !important; background: #fff; }
      .plain-qrcode::before {
        content: ""; display: block; width: 164px; height: 164px; margin: 1px;
        background: repeating-conic-gradient(#242424 0 25%, #fff 0 50%) 0 0 / 16px 16px;
      }
    </style></head><body>
      <div class="scan-login-panel">
        <div class="scan-login-panel__qrcode"><div class="plain-qrcode" role="img" aria-label="登录二维码"></div></div>
      </div>
    </body></html>`,
  }));
  await page.goto(url);
  await installNightshift(page);
  await expect(page.locator('html')).toHaveAttribute('data-nightshift-active', '');
  await expect(page.locator('body')).not.toHaveCSS('background-color', 'rgb(255, 255, 255)');

  const frame = page.locator('.scan-login-panel__qrcode');
  await expect(frame).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(page.locator('.plain-qrcode')).toHaveCSS('filter', 'none');

  // The white padding between the frame edge and the code is the quiet zone.
  const shot = PNG.sync.read(await frame.screenshot());
  const offset = ((shot.height >> 1) * shot.width + 4) * 4;
  expect([shot.data[offset], shot.data[offset + 1], shot.data[offset + 2]].every((value) => value > 240)).toBe(true);

  await page.evaluate(() => window.setNightshiftTestMode('light'));
  await expect(page.locator('html')).not.toHaveAttribute('data-nightshift-active', '');
  await expect(frame).toHaveCSS('background-color', 'rgb(255, 255, 255)');
});
