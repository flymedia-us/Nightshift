import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import backgroundHarness from '../helpers/background-harness.cjs';

const resources = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../Nightshift Extension/Resources');

async function extensionPage(context, name, service, tabURL = 'https://example.com/page') {
  const page = await context.newPage();
  await page.route('https://nightshift.test/**', async (route) => {
    const name = path.basename(new URL(route.request().url()).pathname);
    const body = await readFile(path.join(resources, name));
    const contentType = name.endsWith('.js') ? 'text/javascript' : name.endsWith('.css') ? 'text/css' : name.endsWith('.png') ? 'image/png' : 'text/html';
    await route.fulfill({ body, contentType });
  });
  await page.exposeFunction('settingsTransport', service);
  await page.exposeFunction('storageTransport', (defaults) => service.storage.get(defaults));
  await page.addInitScript(({ tabURL }) => {
    const listeners = [];
    window.dispatchExtensionStorage = (changes) => listeners.forEach((listener) => listener(changes, 'local'));
    window.browser = {
      storage: {
        local: { async get(defaults) { return window.storageTransport(defaults); } },
        onChanged: { addListener(listener) { listeners.push(listener); } },
      },
      tabs: {
        async query() { return [{ url: tabURL }]; },
        async create({ url }) { window.optionsOpened = url; },
      },
      runtime: {
        getURL(path) { return `https://nightshift.test/${path}`; },
        async sendMessage(message) {
          return window.settingsTransport(message);
        },
      },
    };
  }, { tabURL });
  const unsubscribe = service.subscribe((changes) => page.evaluate((changes) => window.dispatchExtensionStorage?.(changes), changes).catch(() => {}));
  page.on('close', unsubscribe);
  await page.goto(`https://nightshift.test/${name}`);
  return page;
}

function service(initial = {}) {
  const background = backgroundHarness.createHarness({ local: initial });
  const request = (message) => message.type === 'updateSettings' ? background.update(message.change) : background.load();
  return Object.assign(request, background);
}

async function expectExtensionAppearance(page, dark) {
  // Inspect rendered colors, not merely a class or color-scheme declaration.
  await expect.poll(() => page.evaluate((dark) => {
    const brightness = (color) => {
      const components = color.match(/[\d.]+/g).slice(0, 3).map(Number);
      return components.reduce((sum, value) => sum + value, 0) / 3;
    };
    const body = getComputedStyle(document.body);
    const field = document.querySelector('#excluded-site-host');
    const input = field ? getComputedStyle(field) : body;
    return dark
      ? brightness(body.backgroundColor) < 80 && brightness(body.color) > 180 && brightness(input.backgroundColor) < 80
      : brightness(body.backgroundColor) > 200 && brightness(body.color) < 80 && brightness(input.backgroundColor) > 200;
  }, dark)).toBe(true);
}

for (const name of ['popup.html', 'options.html']) {
for (const system of ['light', 'dark']) {
  test(`${name} renders Nightshift's appearance independently of a ${system} system`, async ({ browser }) => {
    const context = await browser.newContext({ colorScheme: system });
    try {
      const shared = service({ globalMode: 'dark' });
      const page = await extensionPage(context, name, shared);
      await expectExtensionAppearance(page, true);
      await page.getByRole('radio', { name: /始终浅色/ }).check();
      await expectExtensionAppearance(page, false);
      await page.getByRole('radio', { name: /跟随系统/ }).check();
      await expectExtensionAppearance(page, system === 'dark');
      await page.emulateMedia({ colorScheme: system === 'dark' ? 'light' : 'dark' });
      await expectExtensionAppearance(page, system !== 'dark');
      await page.getByRole('radio', { name: /始终深色/ }).check();
      await expectExtensionAppearance(page, true);
      const reopened = await extensionPage(context, name, shared);
      await expectExtensionAppearance(reopened, true);
    } finally {
      await context.close();
    }
  });
}
}

test('popup supports keyboard mode changes, protected pages, and settings discovery', async ({ context }) => {
  const page = await extensionPage(context, 'popup.html', service(), 'safari://settings');
  await expect(page.getByRole('radio', { name: /跟随系统/ })).toBeChecked();
  await expect(page.getByRole('checkbox', { name: /在此网站上启用/ })).toBeDisabled();
  const dark = page.getByRole('radio', { name: /始终深色/ });
  await dark.focus();
  await page.keyboard.press('Space');
  await expect(dark).toBeChecked();
  await expect(page.getByRole('status')).toHaveText('已保存');
  await expectExtensionAppearance(page, true);
  await expect(page.getByRole('button', { name: 'Manage excluded websites…' })).toHaveCount(0);
  const settings = page.getByRole('button', { name: '打开 Nightshift 设置' });
  await settings.focus();
  await page.keyboard.press('Enter');
  await expect.poll(() => page.evaluate(() => window.optionsOpened)).toBe('https://nightshift.test/options.html');
});

test('popup palette follows saved mode even when Safari retains a native popover color scheme', async ({ context }) => {
  const page = await extensionPage(context, 'popup.html', service({ globalMode: 'dark' }));
  await page.addStyleTag({ content: ':root { color-scheme: dark !important; }' });
  await page.getByRole('radio', { name: /始终浅色/ }).check();
  await expectExtensionAppearance(page, false);
  await page.addStyleTag({ content: ':root { color-scheme: light !important; }' });
  await page.getByRole('radio', { name: /始终深色/ }).check();
  await expectExtensionAppearance(page, true);
});

test('settings separate all four layers, export only public manual sites, and handle false positives', async ({ context }) => {
  const shared = service({ disabledSites: ['www.samfriedman.art', 'localhost:3000', '192.168.50.249:8000'], autoDisabledSites: ['www.youtube.com', 'photopea.com', 'docs.google.com'] });
  const page = await extensionPage(context, 'options.html', shared);
  for (const title of ['我的手动排除', '自动检测的排除', 'Nightshift 排除列表', 'Dark Reader 排除列表']) {
    await expect(page.getByRole('heading', { name: title, exact: title !== '自动检测的排除' })).toBeVisible();
  }
  await expect(page.locator('#excluded-sites .site-name')).toHaveText(['192.168.50.249:8000', 'localhost:3000', 'www.samfriedman.art']);
  await expect(page.locator('#detected-sites .site-name')).toHaveText(['www.youtube.com']);
  await page.locator('#export-section summary').click();
  await expect(page.getByRole('textbox', { name: '公开的手动排除项' })).toHaveValue('www.samfriedman.art');
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { async writeText(value) { window.copiedPublicExclusions = value; } } }));
  await page.getByRole('button', { name: '复制公开排除项' }).click();
  await expect.poll(() => page.evaluate(() => window.copiedPublicExclusions)).toBe('www.samfriedman.art');
  await page.evaluate(() => { navigator.clipboard.writeText = async () => { throw new Error('Clipboard denied'); }; });
  await page.getByRole('button', { name: '复制公开排除项' }).click();
  await expect(page.getByRole('textbox', { name: '公开的手动排除项' })).toBeFocused();
  await expect(page.getByRole('status')).toHaveText('请手动选中并复制上方的公开排除项。');
  await page.locator('#nightshift-registry summary').click();
  await page.getByRole('searchbox', { name: '搜索 Nightshift 列表' }).fill('samfriedman');
  await expect(page.locator('#nightshift-sites .site-name')).toHaveText(['www.samfriedman.art']);
  await page.locator('#dark-reader-registry summary').click();
  await page.getByRole('searchbox', { name: '搜索 Dark Reader 列表' }).fill('photopea');
  await expect(page.locator('#dark-reader-sites .site-name')).toHaveText(['photopea.com']);
  await page.getByRole('button', { name: '取消对 www.youtube.com 的排除' }).click();
  await expect(page.getByText('没有自动检测到的排除')).toBeVisible();
  await page.locator('#enabled-overrides summary').click();
  await expect(page.locator('#enabled-sites .site-name')).toHaveText(['www.youtube.com']);
  await page.getByRole('button', { name: '让 www.youtube.com 恢复自动规则' }).click();
  await expect(page.getByText('没有单独启用的网站')).toBeVisible();
  const reopened = await extensionPage(context, 'options.html', shared);
  await expect(reopened.locator('#excluded-sites .site-name')).toHaveText(['192.168.50.249:8000', 'localhost:3000', 'www.samfriedman.art']);
  await expect(reopened.locator('#detected-sites .site-name')).toHaveCount(0);
});

test('excluded sites validate, normalize, persist across pages, and render addresses as text', async ({ context }) => {
  const shared = service();
  const page = await extensionPage(context, 'options.html', shared);
  const host = page.getByRole('textbox', { name: '网站地址' });
  const add = page.getByRole('button', { name: '排除网站' });
  await host.fill('file:///private/test');
  await add.click();
  await expect(page.getByRole('status')).toHaveText('请输入有效的网站地址');
  await expect(host).toBeFocused();
  await host.fill('https://EXAMPLE.com:8443/path?x=1');
  await page.keyboard.press('Enter');
  await expect(page.locator('#excluded-sites .site-name')).toHaveText('example.com:8443');
  await expect(page.getByRole('status')).toHaveText('已排除该网站');
  const reopened = await extensionPage(context, 'options.html', shared);
  await expect(reopened.locator('#excluded-sites .site-name')).toHaveText('example.com:8443');
  await reopened.getByRole('button', { name: '从排除列表中移除 example.com:8443' }).click();
  await expect(reopened.getByText('没有手动排除')).toBeVisible();
  await expect(page.getByText('没有手动排除')).toBeVisible();
});

test('settings appearance controls persist, share popup changes, and preserve website exclusions', async ({ context }) => {
  const shared = service({ globalMode: 'light', disabledSites: ['saved.example'] });
  const options = await extensionPage(context, 'options.html', shared);
  await expect(options.getByRole('heading', { name: '外观', exact: true })).toBeVisible();
  await expect(options.getByRole('heading', { name: '已排除的网站', exact: true })).toBeVisible();
  await expect(options.getByRole('radio', { name: /始终浅色/ })).toBeChecked();
  await options.getByRole('radio', { name: /始终深色/ }).check();
  await expect(options.locator('#appearance-status')).toHaveText('已保存');
  await expectExtensionAppearance(options, true);
  const popup = await extensionPage(context, 'popup.html', shared);
  await expect(popup.getByRole('radio', { name: /始终深色/ })).toBeChecked();
  await expectExtensionAppearance(popup, true);
  await popup.getByRole('radio', { name: /始终浅色/ }).check();
  await expect(popup.getByRole('status')).toHaveText('已保存');
  await expectExtensionAppearance(popup, false);
  await expect(options.getByRole('radio', { name: /始终浅色/ })).toBeChecked();
  await expectExtensionAppearance(options, false);
  await options.getByRole('radio', { name: /始终深色/ }).check();
  await expect(options.locator('#appearance-status')).toHaveText('已保存');
  await expect(popup.getByRole('radio', { name: /始终深色/ })).toBeChecked();
  await expectExtensionAppearance(popup, true);
  await options.getByRole('radio', { name: /跟随系统/ }).check();
  await expect(options.locator('#appearance-status')).toHaveText('已保存');
  const reopened = await extensionPage(context, 'options.html', shared);
  await expect(reopened.getByRole('radio', { name: /跟随系统/ })).toBeChecked();
  await expect(reopened.locator('#excluded-sites .site-name')).toHaveText('saved.example');
});

test('Safari profiles remain independent while same-profile pages receive storage events', async ({ browser }) => {
  const personalStorage = service({ disabledSites: ['saved.example'] });
  const workStorage = service({ disabledSites: ['saved.example'] });
  const personal = await browser.newContext();
  const work = await browser.newContext();
  try {
    const options = await extensionPage(personal, 'options.html', personalStorage);
    const remove = options.getByRole('button', { name: '从排除列表中移除 saved.example' });
    await remove.focus();
    const popup = await extensionPage(work, 'popup.html', workStorage);
    await popup.getByRole('checkbox', { name: /在此网站上启用/ }).uncheck();
    await popup.getByRole('radio', { name: /始终浅色/ }).check();
    await expect(popup.getByRole('status')).toHaveText('已保存');
    await expect(options.locator('#excluded-sites .site-name')).toHaveText(['saved.example']);
    await expect(options.getByRole('radio', { name: /跟随系统/ })).toBeChecked();
    await expect(remove).toBeFocused();
    const sameProfilePopup = await extensionPage(personal, 'popup.html', personalStorage);
    await sameProfilePopup.getByRole('checkbox', { name: /在此网站上启用/ }).uncheck();
    await expect(options.locator('#excluded-sites .site-name')).toHaveText(['example.com', 'saved.example']);
    const reopenedWork = await extensionPage(work, 'options.html', workStorage);
    await expect(reopenedWork.getByRole('radio', { name: /始终浅色/ })).toBeChecked();
    await expect(reopenedWork.locator('#excluded-sites .site-name')).toHaveText(['example.com', 'saved.example']);
  } finally {
    await personal.close();
    await work.close();
  }
});

test('removed Safari storage keys reset open controls to defaults', async ({ context }) => {
  const storage = service({ globalMode: 'dark', disabledSites: ['saved.example'] });
  const options = await extensionPage(context, 'options.html', storage);
  await expect(options.getByRole('radio', { name: /始终深色/ })).toBeChecked();
  await storage.storage.remove(['globalMode', 'disabledSites']);
  await expect(options.getByRole('radio', { name: /跟随系统/ })).toBeChecked();
  await expect(options.getByText('没有手动排除')).toBeVisible();
});

for (const name of ['popup.html', 'options.html']) {
test(`${name} reports failed storage writes without losing saved appearance`, async ({ context }) => {
  const storage = service();
  const page = await extensionPage(context, name, storage);
  const status = name === 'popup.html' ? page.getByRole('status') : page.locator('#appearance-status');
  await page.getByRole('radio', { name: /始终深色/ }).check();
  await expect(status).toHaveText('已保存');
  await expectExtensionAppearance(page, true);
  storage.failWrites(true);
  await page.getByRole('radio', { name: /始终浅色/ }).click();
  await expect(status).toContainText('保存失败');
  await expect(page.getByRole('radio', { name: /始终深色/ })).toBeChecked();
  await expectExtensionAppearance(page, true);
  storage.failWrites(false);
  await page.getByRole('radio', { name: /始终浅色/ }).click();
  await expect(status).toHaveText('已保存');
  await expectExtensionAppearance(page, false);
});
}
