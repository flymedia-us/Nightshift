# Nightshift

## 简介

Nightshift 是 macOS Safari 的深色模式扩展。本仓库是原版 [unmade/Nightshift](https://github.com/unmade/Nightshift) 的现代化分支，保留 MIT 许可证与提交历史。相对原版修复的问题：

- 整页反色改为保留图片像素的动态换肤：照片与渐变背景不再被翻转
- 修复 Google 文档与表格的文字、单元格对比度
- 新增站点自带深色主题的自动识别，包含页面加载后才切换主题的情况
- 排除名单拆成四类来源，每个 Safari 描述文件独立保存设置
- 修复百度首页搜索框的白色外框与黑白高频闪烁
- 修复哔哩哔哩评论区「点击查看」折叠回复按钮在深色模式下不可见的问题
- 修复 QQ 邮箱登录页二维码在深色模式下缺少白色静区、导致手机无法识别的问题
- 扩展、原生 App 与辅助脚本全量简体中文化

Nightshift is a completely free, open-source Safari Web Extension for macOS that gives websites a dark appearance. There are no ads, accounts, subscriptions, trials, or in-app purchases. This Fly Media edition modernizes the original [unmade/Nightshift](https://github.com/unmade/Nightshift) project while retaining its MIT license and commit history.

- Product page: <https://apps.flymedia.us/nightshift/>
- Support: <https://apps.flymedia.us/nightshift/support/>
- Privacy policy: <https://apps.flymedia.us/nightshift/privacy/>
- Report a bug or suggest a feature: <https://github.com/flymedia-us/Nightshift/issues>

Official public distribution is exclusively through the **Mac App Store**. The source remains public, and developers can build Nightshift themselves. Historical private maintainer testing builds are separate from the official distribution channel.

The current source/development version is **1.0.21 (36)**. The popup and settings page follow Nightshift’s selected appearance. Settings controls the global appearance and separates the four exclusion sources. The popup has a top-right settings icon and shows the domain for its website control. Public manual exclusions can be exported for explicit maintainer review and included in a future App Store update. The dynamic theme preserves background photos such as Gmail's theme image.

## Appearance modes

- **Always Light** leaves websites unchanged. It does not override a website's own dark theme.
- **Always Dark** applies Nightshift's dynamic dark theme at all times.
- **System** applies Nightshift whenever macOS is using Dark Mode.

Nightshift can also be disabled for individual sites from its Safari toolbar popup. Mode and site changes update open tabs immediately within a profile. Preferences and manual exclusions persist in Safari’s `browser.storage.local` across restarts. Each Safari profile has its own independent settings. Enable Nightshift and grant website access separately in each Safari profile.

When active, Nightshift excludes sites listed in its repo-owned compatibility registry, generated from the vendored Dark Reader snapshot plus the developer-maintained `Config/manual-dark-sites.config` additions. Sites outside those lists are also left alone when the page declares a dark theme in its markup, matches the registry's detector hints, or renders a layout where at least 85 % of sampled surfaces are dark; media elements are skipped and one light surface makes the page mixed rather than dark. See [native dark-theme detection](docs/native-dark-detection.md). You can re-enable any listed site from the toolbar popup.

Click the **settings icon** at the top right of Nightshift's toolbar popup to manage exclusions. The same settings page separates your manual exclusions, auto-detected exclusions, Nightshift's bundled list, and Dark Reader's bundled list. Bundled lists are searchable and read-only. You can enable a false-positive detection, override a bundled exclusion from the toolbar, or restore automatic rules. Manual exclusions always win.

The maintainer's personal MacBook can export its public manual exclusions for explicit promotion into the Nightshift master list. No user's preferences are uploaded or added automatically. See [the maintainer workflow](docs/maintainer-exclusions.md).

## Architecture

- A bundled, pinned Dark Reader dynamic engine recolors CSS surfaces, text, and borders without page inversion. Background images and ordinary media keep their pixels. A host-scoped screen-only filter gives Google Docs text and Google Sheets cells light-on-gray contrast. Only the editor drawing tiles are filtered; graphics painted into those tiles share the treatment. Saved formatting, separate images, and other canvases are unchanged; the canvas filters apply only on screen. Sheets editing ink and color swatches are preserved because Sheets reads them back into saved formatting.
- A Manifest V3 Safari Web Extension implements the toolbar popup, saved preferences, per-site policy, and page styling. Safari starts the content script once per registered copy of the extension, so two copies of the same bundle id produce two instances in one document. The first instance claims the document with a flag in its content world and a duplicate exits before touching the page, which keeps two settings snapshots from toggling one page's theme against each other.
- A small SwiftUI container app explains the extension and opens Safari's extension settings.
- Safari’s `browser.storage.local` is the only preference store. The profile’s background worker serializes individual changes to avoid lost updates from concurrent tabs. Standard storage events update the popup, settings, and pages in that profile. There is no native preference bridge, cross-profile sync, polling, or retry journal. Existing Safari preference keys are retained on upgrade.
- Native dark-site registries regenerate during every Xcode build, and tests verify that the shipped lists match the imported and manually maintained source files.
- Shared, framework-free JavaScript policy code is covered by Node's built-in test runner.
- The Xcode project is generated from `project.yml` with XcodeGen and remains checked in for CI and contributors who do not have XcodeGen installed.

Nightshift requires macOS 13.7.7 or later and Safari 18.6 or later. This excludes Monterey, whose Safari cannot load the extension. Compatibility below the release-test matrix is best effort; macOS 15, 26, and 27 are the required release targets.

## Local development

Requirements:

- macOS 26 or later for full application builds (the Icon Composer asset compiler crashes on macOS 15 build hosts; storage/policy tests still run there)
- Xcode 26 or later
- Node.js 24 (see `.node-version`)
- [XcodeGen](https://github.com/yonaskolb/XcodeGen) (`brew install xcodegen`)

Run the full local verification suite:

```sh
npm ci --ignore-scripts
npm run check:theme-engine
make verify
```

Or run individual steps:

```sh
make check          # JavaScript syntax checks
make test           # JavaScript behavior and Safari storage regression tests
make smoke          # Live WebKit smoke tests for representative popular sites
make build          # Regenerate and build the app without signing
make analyze        # Run Xcode's static analyzer
npm run update:dark-reader  # Import the latest official Dark Reader data, then regenerate
npm run generate:dark-sites  # Regenerate after editing either source list directly
npm run bundle:theme-engine # Regenerate the bundled engine after changing its pinned dependency or patches
npm run check:theme-engine  # Verify the committed engine matches the pinned dependency and patches
npm run test:webkit        # Deterministic rendering, embedded-frame, and settings UI regressions
```

`Nightshift Extension/Resources/darkreader.js` is a committed build input, generated from the pinned npm package. Do not edit it directly. The bundler isolates its messaging shim and applies guarded patches for inline background images, relative image URLs, page API isolation, and original Google Sheets editing ink. CI checks the generated resource against that source. Updating the compatibility lists with `npm run update:dark-reader` does not update the engine; those are separate inputs.

To run Nightshift in Safari:

1. Run `make open`.
2. Select the **Nightshift** scheme and a development team in Xcode.
3. Build and run the app.
4. In Safari, open **Settings → Extensions**, enable Nightshift, and grant website access.
5. Use the Nightshift toolbar item to choose an appearance mode or disable Nightshift for the current site.

When testing a change, install the freshly built app in `/Applications/Nightshift.app` and verify the version in Safari’s extension settings. Quit Safari before replacing the entire app bundle (copying over an old Debug bundle can leave extra binaries that invalidate the signature). Use Apple Development signing for local development. Official public updates use the App Store signing/export workflow below. Keep unsigned analyzer builds out of the active app/extension registration.

If Safari still shows a generic extension icon after rebuilding, quit Safari and run the newly built
container app once. Safari caches registered extension bundles; each Nightshift build uses an incremented
bundle version so the current toolbar artwork replaces any previously registered copy.

## App Store builds

Use `make app-store-archive` followed by `make app-store-export`. This exports a universal, App Store-signed package locally and verifies its exact bundled resources, versions, privacy manifests, signing team, sandbox, and architectures. It does not upload or submit. See [`AppStore/app-store-connect.md`](AppStore/app-store-connect.md) for account and listing requirements.

## Private maintainer testing

Previous ad-hoc app/ZIP handoffs were private tests on the maintainer's own Macs. Prepare another such handoff only when explicitly requested. These artifacts are not an official public release channel. The retained Developer ID/notarization packaging utility is legacy tooling; public releases use the App Store workflow above. Local source builds remain supported by the development instructions.

Historical beta installation requirements are recorded in [`docs/beta-installation.txt`](docs/beta-installation.txt), including enabling unsigned extensions after each Safari restart and using the included registration repair if discovery fails. Existing backups and private test artifacts are retained.

## Website smoke tests

The opt-in smoke suite opens representative public pages in Playwright's WebKit engine, injects the same
theme engine shipped by Nightshift, checks that colors darken without filtering images, and writes
screenshots to `.build/smoke/` for visual review. It intentionally does not run as part of `npm test` because
public websites and network access are not deterministic CI dependencies.

Install the WebKit runtime once, then run the suite:

```sh
npm run smoke:install
npm run icons       # Regenerate Safari extension and toolbar PNGs from SVG masters
make smoke
```

Use `NIGHTSHIFT_SMOKE_SITE=github` to run one case, or `NIGHTSHIFT_SMOKE_HEADED=1` to watch the browser.

Run the deterministic image-preservation checks without contacting public websites:

```sh
npx playwright test --config Tests/smoke/playwright.config.js image-preservation.spec.js google-docs-rendering.spec.js
```

These checks compare rendered image pixels with Nightshift on and off, cover CSS and inline backgrounds, CSS variables, pseudo-elements, external stylesheet image paths, images, and canvases, and verify dynamic content and restoration of the original colors. They exercise the bundled scripts in WebKit; installation and activation must also be checked in Safari. On October 2, 2026, the development-signed 1.0.11 (24) was verified in local Safari 27, including Gmail's starfield background, its popup, mode switching, and all three existing profiles. On October 4, development-signed 1.0.12 (27) was verified in local Safari 27: existing/new Docs text, Sheets cells and formula-bar contrast, original saved Sheets ink in Light mode, Gmail’s unchanged starfield and unfiltered CSS backgrounds, all three enabled profiles, System mode restored, and unsigned extensions off. These checks do not establish installation or runtime activation of the unsigned beta on another Mac.

## Project structure

- `Nightshift/` — SwiftUI macOS container app
- `Nightshift Extension/` — native Web Extension host and Manifest V3 resources
- `Tests/` — Node tests for extension behavior
- `Config/manual-dark-sites.config` — developer-owned additions to the imported compatibility list
- `Artwork/` — source SVGs and deterministic Safari PNG renderer
- `Icon/Nightshift Icon.icon` — source-of-truth macOS app icon authored in Apple Icon Composer with Liquid Glass layers
- `AppStore/` — versioned listing copy, App Store Connect handoff, review notes, and screenshot production guidance
- `project.yml` — source of truth for Xcode targets and build settings
- `.github/workflows/ci.yml` — JavaScript/WebKit tests, storage/policy tests on macOS 15/26 and the Xcode 27 preview runner, and full unsigned builds on macOS 26/Xcode 27

## Repository setup

- `origin` — public Fly Media repository: `git@github.com:flymedia-us/Nightshift.git`
- `upstream` — original project: `https://github.com/unmade/Nightshift.git`

Fetch future upstream changes with `git fetch upstream`.

## Release preparation

See [`LAUNCH_CHECKLIST.md`](LAUNCH_CHECKLIST.md) for the remaining App Store, compatibility, accessibility, and release gates. The ready-to-enter listing handoff is in [`AppStore/app-store-connect.md`](AppStore/app-store-connect.md). Large screenshot binaries and all credentials intentionally live outside this repository.

## License

Nightshift is available under the MIT License. See [`LICENSE`](LICENSE). The original copyright and license notice are retained.
The bundled Dark Reader engine, compatibility data, local patches, and their attribution are documented in [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).

The popup settings cog is Apple’s `gearshape.fill` SF Symbol, rendered with AppKit. Regenerate the bundled mask on macOS with `npm run icons:settings`; see [third-party notices](THIRD_PARTY_NOTICES.md).
