"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const resourceDirectory = path.join(__dirname, "..", "Nightshift Extension", "Resources");
const policySource = fs.readFileSync(path.join(resourceDirectory, "theme-policy.js"), "utf8");
const settingsStoreSource = fs.readFileSync(path.join(resourceDirectory, "settings-store.js"), "utf8");
const contentSource = fs.readFileSync(path.join(resourceDirectory, "content.js"), "utf8");
const knownDarkSites = require(path.join(resourceDirectory, "known-dark-sites.js"));
const manualDarkSites = require(path.join(resourceDirectory, "manual-dark-sites.js"));
const themeDetector = require(path.join(resourceDirectory, "theme-detector.js"));

function createHarness({ host = "example.com", systemIsDark = false, storedSettings = {}, tabURL = "", rootClassName = "", bodyClassName = "", metaColorScheme = null, trackObserver = false, knownSitesOverride = null } = {}) {
    const attributes = new Set();
    // Observed targets stand in for the real MutationObserver: the content
    // script attaches one per document target, and tests drive them directly.
    const observers = [];
    class MutationObserverStub {
        constructor(callback) { this.callback = callback; }
        observe(target, options) { observers.push({ target, options, callback: this.callback }); }
        disconnect() {}
    }
    let systemListener;
    let storageListener;
    let engineActive = false;
    const pageListeners = new Map();
    const savedSettings = [];
    const themeStates = [];
    let observerCount = 0;

    const root = {
        className: rootClassName,
        getAttribute: () => null,
        toggleAttribute(name, force) {
            if (force) {
                attributes.add(name);
            } else {
                attributes.delete(name);
            }
        },
    };

    const body = {
        className: bodyClassName,
        parentElement: root,
        getAttribute: () => null,
    };

    const mediaQuery = {
        matches: systemIsDark,
        addEventListener(_event, listener) {
            systemListener = listener;
        },
    };

    const browser = {
        storage: {
            local: {
                get: async () => storedSettings,
                set: async (value) => { savedSettings.push(structuredClone(value)); },
            },
            onChanged: {
                addListener(listener) {
                    storageListener = listener;
                },
            },
        },
    };

    const globals = {
        URL,
        browser,
        console,
        setTimeout,
        clearTimeout,
        MutationObserver: MutationObserverStub,
        document: {
            documentElement: root,
            body,
            readyState: "complete",
            querySelector: (selector) => selector === 'meta[name="color-scheme"]' && metaColorScheme !== null
                ? { content: metaColorScheme }
                : null,
        },
        NightshiftKnownDarkSites: knownSitesOverride ?? knownDarkSites,
        NightshiftManualDarkSites: manualDarkSites,
        NightshiftThemeDetector: themeDetector,
        NightshiftThemeEngine: {
            setActive(active) {
                engineActive = active;
                themeStates.push(active);
            },
            isActive: () => engineActive,
        },
        window: {
            location: { host },
            matchMedia: () => mediaQuery,
            addEventListener(event, listener) {
                pageListeners.set(event, listener);
            },
        },
    };
    if (trackObserver) {
        globals.MutationObserver = class {
            observe() { observerCount += 1; }
        };
    }

    const context = vm.createContext(globals);

    if (tabURL) browser.runtime = { sendMessage: async () => ({ disabledSites: [], ...storedSettings, tabHost: new URL(tabURL).host, tabURL }) };

    vm.runInContext(policySource, context);
    vm.runInContext(settingsStoreSource, context);
    vm.runInContext(contentSource, context);

    return {
        isActive: () => attributes.has("data-nightshift-active"),
        hasGoogleDocsMarker: () => attributes.has("data-nightshift-google-docs"),
        get observerCount() { return observerCount; },
        async settle() {
            await new Promise((resolve) => setImmediate(resolve));
        },
        setSystemAppearance(isDark) {
            mediaQuery.matches = isDark;
            systemListener({ matches: isDark });
        },
        updateStorage(changes) {
            storageListener(changes, "local");
        },
        savedSettings,
        themeStates,
        body,
        bodyClassName: (value) => { body.className = value; },
        observers,
        // Fire the observers watching a target, as a real mutation would.
        mutate(target) {
            for (const observer of observers.filter((entry) => entry.target === target)) {
                observer.callback([{ target, type: "attributes" }], observer);
            }
        },
    };
}

test("content script applies the default System mode before async storage loads", () => {
    assert.equal(createHarness({ systemIsDark: true }).isActive(), true);
    assert.equal(createHarness({ systemIsDark: false }).isActive(), false);
});

test("bundled parent exclusions apply to third-party frames without a detection cache", async () => {
    const frame = createHarness({ tabURL: "https://chatgpt.com/c/example", storedSettings: { globalMode: "dark" } });
    await frame.settle();
    assert.equal(frame.isActive(), false);
    assert.equal(frame.savedSettings.length, 0);
    const enabledFrame = createHarness({ tabURL: "https://chatgpt.com/c/example", storedSettings: { globalMode: "dark", enabledSites: ["chatgpt.com"] } });
    await enabledFrame.settle();
    assert.equal(enabledFrame.isActive(), true);
});

test("path-specific parent exclusions do not disable unrelated parent paths", async () => {
    const app = createHarness({ tabURL: "https://discord.com/app", storedSettings: { globalMode: "dark" } });
    const login = createHarness({ tabURL: "https://discord.com/blog", storedSettings: { globalMode: "dark" } });
    await Promise.all([app.settle(), login.settle()]);
    assert.equal(app.isActive(), false);
    assert.equal(login.isActive(), true);
});

test("Google Docs keeps its custom rendering marker without being registry-excluded", () => {
    const docs = createHarness({ host: "docs.google.com", systemIsDark: false });
    const otherSite = createHarness({ host: "docs.google.com.evil.example", systemIsDark: false });
    assert.equal(docs.hasGoogleDocsMarker(), true);
    assert.equal(otherSite.hasGoogleDocsMarker(), false);
});

test("stored Always Dark activates Nightshift on a light system", async () => {
    const harness = createHarness({ storedSettings: { globalMode: "dark" } });
    assert.equal(harness.isActive(), false);
    await harness.settle();
    assert.equal(harness.isActive(), true);
});

test("storage changes update an already-open page", async () => {
    const harness = createHarness({ systemIsDark: true });
    await harness.settle();
    assert.equal(harness.isActive(), true);

    harness.updateStorage({ globalMode: { newValue: "light" } });
    assert.equal(harness.isActive(), false);
});

test("System mode responds to live appearance changes", async () => {
    const harness = createHarness({ systemIsDark: false });
    await harness.settle();
    harness.setSystemAppearance(true);
    assert.equal(harness.isActive(), true);
    harness.setSystemAppearance(false);
    assert.equal(harness.isActive(), false);
});

test("site exclusions deactivate an already-open page", async () => {
    const harness = createHarness({ storedSettings: { globalMode: "dark" } });
    await harness.settle();
    assert.equal(harness.isActive(), true);

    harness.updateStorage({ disabledSites: { newValue: ["example.com"] } });
    assert.equal(harness.isActive(), false);
    assert.equal(harness.themeStates.at(-1), false);
});

test("bundled entries are excluded without being saved as detections", async () => {
    const harness = createHarness({ host: "photopea.com", storedSettings: { globalMode: "dark" } });
    await harness.settle();
    assert.equal(harness.isActive(), false);
    assert.equal(harness.savedSettings.length, 0);
});

test("known dark-site entries are excluded even when System is currently light", async () => {
    const harness = createHarness({ host: "drive.google.com", storedSettings: { globalMode: "system" } });
    await harness.settle();
    assert.equal(harness.isActive(), false);
    assert.equal(harness.savedSettings.length, 0);
});

test("Google Drive stays excluded while Google Docs remains enabled", async () => {
    const drive = createHarness({ host: "drive.google.com", storedSettings: { globalMode: "dark" } });
    const docs = createHarness({ host: "docs.google.com", storedSettings: { globalMode: "dark" } });
    await Promise.all([drive.settle(), docs.settle()]);
    assert.equal(drive.isActive(), false);
    assert.equal(docs.isActive(), true);
});

test("Google Docs clears a stale native-dark exclusion and remains active", async () => {
    const docs = createHarness({
        host: "docs.google.com",
        storedSettings: { globalMode: "dark", autoDisabledSites: ["docs.google.com"] },
    });
    await docs.settle();
    assert.equal(docs.isActive(), true);
    assert.deepEqual(docs.savedSettings.at(-1).autoDisabledSites, []);
});

test("a stale known-site exclusion is removed when the site is not listed", async () => {
    const harness = createHarness({
        storedSettings: { globalMode: "dark", autoDisabledSites: ["example.com"] },
    });
    await harness.settle();
    assert.deepEqual(harness.savedSettings.at(-1).autoDisabledSites, []);
});

test("GitHub is automatically excluded by the shipped manual registry", async () => {
    const harness = createHarness({ host: "github.com", systemIsDark: true, storedSettings: { globalMode: "dark" } });
    assert.equal(harness.isActive(), false);
    await harness.settle();
    assert.equal(harness.isActive(), false);
    assert.equal(harness.savedSettings.length, 0);
});

test("clearing a legacy registry cache preserves other hosts and manual exclusions", async () => {
    const harness = createHarness({ host: "github.com", storedSettings: { globalMode: "dark", disabledSites: ["manual.example"], autoDisabledSites: ["docs.google.com", "github.com", "photopea.com"] } });
    await harness.settle();
    assert.deepEqual(harness.savedSettings.at(-1).disabledSites, ["manual.example"]);
    assert.deepEqual(harness.savedSettings.at(-1).autoDisabledSites, ["docs.google.com", "photopea.com"]);
});

test("a page that declares its own dark theme is left alone", async () => {
    const harness = createHarness({ rootClassName: "theme-dark", storedSettings: { globalMode: "dark" } });
    await harness.settle();
    assert.equal(harness.isActive(), false);
    assert.deepEqual(harness.savedSettings.at(-1).autoDisabledSites, ["example.com"]);
});

test("a dark color-scheme declaration is enough to respect the site theme", async () => {
    const harness = createHarness({ metaColorScheme: "dark", storedSettings: { globalMode: "dark" } });
    await harness.settle();
    assert.equal(harness.isActive(), false);
});

test("native detection can be switched off to restore the previous behaviour", async () => {
    const harness = createHarness({ rootClassName: "theme-dark", storedSettings: { globalMode: "dark", nativeDetection: false } });
    await harness.settle();
    assert.equal(harness.isActive(), true);
});

test("a light page still receives the dynamic theme", async () => {
    const harness = createHarness({ storedSettings: { globalMode: "dark" } });
    await harness.settle();
    assert.equal(harness.isActive(), true);
    assert.equal(harness.savedSettings.length, 0);
});

test("an explicitly enabled site overrides its own dark theme", async () => {
    const harness = createHarness({ rootClassName: "theme-dark", storedSettings: { globalMode: "dark", enabledSites: ["example.com"] } });
    await harness.settle();
    assert.equal(harness.isActive(), true);
    assert.equal(harness.savedSettings.length, 0);
});

test("observers are attached without a body at document_start", () => {
    // Regression: the first applyTheme() runs before <body> exists. Touching the
    // observer bookkeeping too early used to throw and disable the whole script.
    const harness = createHarness({ storedSettings: { globalMode: "dark" } });
    assert.ok(harness.observers.length >= 1);
    assert.ok(harness.observers.every((entry) => entry.target));
});

test("a theme marker added to the body after load stops the engine", async () => {
    const harness = createHarness({ storedSettings: { globalMode: "dark" } });
    await harness.settle();
    assert.equal(harness.isActive(), true);

    harness.bodyClassName("dark");
    harness.mutate(harness.body);
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.equal(harness.isActive(), false);
});

test("settings load evaluates active detector rules once per pass instead of twice", async () => {
    let calls = 0;
    const wrappedKnown = {
        ...knownDarkSites,
        activeRuleFor(location, doc) {
            calls += 1;
            return knownDarkSites.activeRuleFor(location, doc);
        },
    };
    const harness = createHarness({ host: "www.youtube.com", storedSettings: { globalMode: "dark" }, knownSitesOverride: wrappedKnown });
    const initialCalls = calls;
    await harness.settle();
    assert.equal(calls - initialCalls, 1);
});
