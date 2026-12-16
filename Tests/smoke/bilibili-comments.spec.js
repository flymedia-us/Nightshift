import { expect, test } from '@playwright/test';
import { installNightshift } from './theme-helper.js';
import { PNG } from 'pngjs';

function lightPixels(buffer) {
  const image = PNG.sync.read(buffer);
  let count = 0;
  for (let i = 0; i < image.data.length; i += 4) {
    if (image.data[i] > 120 && image.data[i + 1] > 120 && image.data[i + 2] > 120) {
      count += 1;
    }
  }
  return count;
}

// Bilibili's comment controls are a bili-text-button web component. Its label
// is slotted into a shadow button whose ::before paints var(--_container-color);
// the component leaves that property unset, so the layer is transparent. Dark
// Reader rewrites the declaration with a white-background fallback (#202124
// after darkening) and the opaque layer then covers "点击查看" completely.
test('Bilibili comment button label stays visible in dark mode', async ({ page }) => {
  const url = 'https://www.bilibili.com/video/BV1X8yNzAEhP/';
  await page.route(url, (route) => route.fulfill({
    contentType: 'text/html',
    body: `<!doctype html><html><head><style>
      html, body { margin: 0; background: #fff; color: #18191c; font: 13px/19.5px sans-serif; }
    </style></head><body>
      <bili-comments></bili-comments>
      <script>
        const comments = document.querySelector('bili-comments');
        const commentsRoot = comments.attachShadow({ mode: 'open' });
        commentsRoot.innerHTML = '<div id="expander-footer"><bili-text-button></bili-text-button></div>';
        const button = commentsRoot.querySelector('bili-text-button');
        button.textContent = '点击查看';
        const buttonRoot = button.attachShadow({ mode: 'open' });
        buttonRoot.innerHTML = '<button class="button"><span class="button__label"><slot></slot></span></button>';
        const sheet = new CSSStyleSheet();
        sheet.replaceSync(\`
          :host { display: inline-flex; height: 24px; font-size: 13px; line-height: 19.5px; }
          .button { display: inline-flex; align-items: center; justify-content: center; inline-size: 100%; height: 100%; position: relative; z-index: 0; background: transparent; border: 0; color: var(--text2, #61666d); }
          .button::before { background-color: var(--_container-color); border-radius: inherit; content: ""; inset: 0px; position: absolute; }
        \`);
        buttonRoot.adoptedStyleSheets = [sheet];
      </script>
    </body></html>`,
  }));
  await page.goto(url);
  await installNightshift(page);
  await expect(page.locator('html')).toHaveAttribute('data-nightshift-active', '');

  const overlay = await page.evaluate(() => {
    const button = document.querySelector('bili-comments').shadowRoot
      .querySelector('bili-text-button').shadowRoot.querySelector('button');
    return getComputedStyle(button, '::before').backgroundColor;
  });
  expect(overlay).toBe('rgba(0, 0, 0, 0)');

  // The label must still render its text pixels instead of a solid overlay.
  const shot = await page.locator('bili-comments').screenshot();
  expect(lightPixels(shot)).toBeGreaterThan(50);
});
