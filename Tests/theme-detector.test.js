"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const detector = require("../Nightshift Extension/Resources/theme-detector.js");

function element({ tagName = "DIV", className = "", attributes = {}, background = "rgba(0, 0, 0, 0)", parent = null, extensionOwned = false } = {}) {
    return {
        tagName,
        className,
        parentElement: parent,
        style: { backgroundColor: background, colorScheme: "" },
        extensionOwned,
        getAttribute(name) {
            return Object.hasOwn(attributes, name) ? attributes[name] : null;
        },
        closest() {
            return extensionOwned ? this : null;
        },
    };
}

// Minimal page model: only what the detector is allowed to read.
function page({
    htmlClassName = "",
    bodyClassName = "",
    htmlAttributes = {},
    bodyAttributes = {},
    colorSchemeMeta = null,
    colorSchemeStyle = "",
    htmlBackground = "rgb(255, 255, 255)",
    bodyBackground = "rgba(0, 0, 0, 0)",
    samples = [],
    width = 1280,
    height = 800,
} = {}) {
    const html = element({ tagName: "HTML", className: htmlClassName, attributes: htmlAttributes });
    html.style = { backgroundColor: htmlBackground, colorScheme: colorSchemeStyle };
    const body = element({ tagName: "BODY", className: bodyClassName, attributes: bodyAttributes, parent: html });
    body.style = { backgroundColor: bodyBackground, colorScheme: "" };

    const styles = new Map([[html, html.style], [body, body.style]]);
    for (const sample of samples) {
        if (sample.parentElement === null) sample.parentElement = body;
        styles.set(sample, sample.style);
    }

    let pointIndex = 0;
    const documentValue = {
        documentElement: html,
        body,
        querySelector(selector) {
            return selector === 'meta[name="color-scheme"]' && colorSchemeMeta !== null
                ? { content: colorSchemeMeta }
                : null;
        },
        elementFromPoint() {
            const sample = samples[pointIndex % Math.max(1, samples.length)];
            pointIndex += 1;
            return sample ?? null;
        },
    };

    const windowValue = {
        innerWidth: width,
        innerHeight: height,
        getComputedStyle(target) {
            return styles.get(target) ?? { backgroundColor: "rgba(0, 0, 0, 0)", colorScheme: "" };
        },
    };

    return { document: documentValue, window: windowValue, html, body, samples, pointCalls: () => pointIndex };
}

test("a dark color-scheme declaration alone identifies a native dark page", () => {
    const result = detector.assess({ ...page({ colorSchemeMeta: "dark" }), location: {} });
    assert.equal(result.nativeDark, true);
    assert.equal(result.decidedBy, "meta:color-scheme=dark");
    assert.equal(result.confidence, "high");
});

test("a light declaration is respected on a page that also renders dark sections", () => {
    const darkCard = element({ className: "hero", background: "rgb(12, 12, 12)" });
    const result = detector.assess({
        ...page({ colorSchemeMeta: "light", samples: [darkCard] }),
        location: {},
    });
    assert.equal(result.nativeDark, false);
    assert.equal(result.decidedBy, "meta:color-scheme=light");
});

test("theme classes and data attributes are read on both html and body", () => {
    assert.equal(detector.assess({ ...page({ htmlClassName: "theme-dark" }), location: {} }).nativeDark, true);
    assert.equal(detector.assess({ ...page({ bodyClassName: "is-dark app" }), location: {} }).nativeDark, true);
    assert.equal(detector.assess({ ...page({ htmlAttributes: { "data-theme": "dark" } }), location: {} }).nativeDark, true);
    assert.equal(detector.assess({ ...page({ bodyAttributes: { "data-bs-theme": "light" } }), location: {} }).nativeDark, false);
});

test("color-scheme style is only trusted while the engine is off", () => {
    const off = detector.assess({ ...page({ colorSchemeStyle: "dark" }), location: {}, engineActive: false });
    assert.equal(off.nativeDark, true);
    assert.equal(off.decidedBy, "style:color-scheme=dark");

    // With Nightshift applied, that value may describe Nightshift's own theme.
    const on = detector.assess({ ...page({ colorSchemeStyle: "dark" }), location: {}, engineActive: true });
    assert.equal(on.nativeDark, false);
    assert.equal(on.confidence, "none");
});

test("the marker Nightshift writes cannot be read back as the page's own declaration", () => {
    // nightshift.css sets `color-scheme: dark` on the marked root. With the
    // marker present that computed value may be Nightshift's, so it must not
    // testify that the page is natively dark.
    const marked = detector.assess({
        ...page({ colorSchemeStyle: "dark", htmlAttributes: { "data-nightshift-active": "" } }),
        location: {},
        engineActive: false,
    });
    assert.equal(marked.nativeDark, false);
    assert.notEqual(marked.decidedBy, "style:color-scheme=dark");

    // The same declaration without the marker is genuine site evidence.
    const unmarked = detector.assess({ ...page({ colorSchemeStyle: "dark" }), location: {}, engineActive: false });
    assert.equal(unmarked.nativeDark, true);
    assert.equal(unmarked.decidedBy, "style:color-scheme=dark");
});

test("a fully dark viewport suppresses the engine when nothing else declares a theme", () => {
    const samples = Array.from({ length: 9 }, (_, index) => element({
        className: `panel-${index}`,
        background: "rgb(18, 18, 18)",
        parent: null,
    }));
    const result = detector.assess({ ...page({ samples }), location: {} });
    assert.equal(result.nativeDark, true);
    assert.match(result.decidedBy, /^sampling:dark:/);
    assert.equal(result.confidence, "medium");
});

test("one light surface in the viewport is not a dark theme", () => {
    const dark = Array.from({ length: 5 }, (_, index) => element({ className: `dark-${index}`, background: "rgb(18, 18, 18)" }));
    const light = element({ className: "article", background: "rgb(255, 255, 255)" });
    const result = detector.assess({ ...page({ samples: [...dark, light] }), location: {} });
    assert.equal(result.nativeDark, false);
    assert.match(result.decidedBy, /^sampling:light:/);
});

test("sampling skips media elements and Nightshift-owned nodes", () => {
    const darkImage = element({ tagName: "IMG", background: "rgb(10, 10, 10)" });
    const engineStyled = element({ className: "panel", background: "rgb(10, 10, 10)", extensionOwned: true });
    const lightSurface = element({ className: "article", background: "rgb(255, 255, 255)" });
    const result = detector.assess({ ...page({ samples: [darkImage, engineStyled, lightSurface] }), location: {} });
    assert.equal(result.nativeDark, false);
    assert.match(result.decidedBy, /^sampling:light:4\/4$/);
});

test("a transparent card inherits the surface behind it", () => {
    const card = element({ className: "card" });
    const model = page({ samples: [card], bodyBackground: "rgb(250, 250, 250)" });
    const result = detector.assess({ ...model, location: {} });
    assert.equal(result.nativeDark, false);
    assert.match(result.decidedBy, /^sampling:light:/);
});

test("registry rules are consulted before rendered colors", () => {
    const knownDarkSites = {
        NO_DARK_THEME_PATTERNS: ["example.com"],
        SYSTEM_THEME_PATTERNS: [],
        patternMatches: (pattern, location) => pattern === "example.com" && location.hostname === "example.com",
        activeRuleFor: () => false,
    };
    const light = detector.assess({ ...page(), location: { hostname: "example.com" }, knownDarkSites });
    assert.equal(light.decidedBy, "detector-hints:no-dark-theme");
});

test("system-theme registry entries follow the appearance they defer to", () => {
    const knownDarkSites = {
        NO_DARK_THEME_PATTERNS: [],
        SYSTEM_THEME_PATTERNS: ["example.com"],
        patternMatches: (pattern, location) => pattern === "example.com" && location.hostname === "example.com",
        activeRuleFor: () => false,
    };
    const darkSystem = detector.assess({ ...page(), location: { hostname: "example.com" }, knownDarkSites, systemIsDark: true });
    const lightSystem = detector.assess({ ...page(), location: { hostname: "example.com" }, knownDarkSites, systemIsDark: false });
    assert.equal(darkSystem.nativeDark, true);
    assert.equal(darkSystem.decidedBy, "detector-hints:system-theme");
    assert.equal(lightSystem.nativeDark, false);
});

test("markup that Nightshift cannot read yields no verdict rather than a guess", () => {
    const model = page();
    model.document.elementFromPoint = undefined;
    const result = detector.assess({ ...model, location: {} });
    assert.equal(result.confidence, "none");
    assert.equal(result.nativeDark, false);
    assert.deepEqual(result.signals, []);
});

test("decide maps user overrides above detection and detection above defaults", () => {
    const host = "example.com";
    const native = { nativeDark: true, confidence: "high", decidedBy: "class:dark" };
    const plain = { nativeDark: false, confidence: "medium", decidedBy: "sampling:light:9/9" };
    const unknown = { nativeDark: false, confidence: "none", decidedBy: "" };

    assert.equal(detector.decide({ settings: { enabledSites: [host], disabledSites: [host] }, host, assessment: native }).state, detector.STATES.USER_FORCED_DARK);
    assert.equal(detector.decide({ settings: { disabledSites: [host] }, host, assessment: plain }).state, detector.STATES.USER_DISABLED);
    assert.equal(detector.decide({ settings: {}, host, assessment: native }).state, detector.STATES.NATIVE_DARK);
    assert.equal(detector.decide({ settings: {}, host, assessment: plain }).state, detector.STATES.NEEDS_DARK);
    assert.equal(detector.decide({ settings: {}, host, assessment: unknown }).state, detector.STATES.MIXED_OR_UNKNOWN);
});

test("unknown pages still get the engine, native dark pages do not", () => {
    assert.equal(detector.shouldDarken(detector.STATES.MIXED_OR_UNKNOWN), true);
    assert.equal(detector.shouldDarken(detector.STATES.NEEDS_DARK), true);
    assert.equal(detector.shouldDarken(detector.STATES.NATIVE_DARK), false);
    assert.equal(detector.shouldDarken(detector.STATES.USER_DISABLED), false);
    assert.equal(detector.shouldDarken(detector.STATES.USER_FORCED_DARK), true);
});

test("the stabilizer needs repeated agreement before a sampling verdict is trusted", () => {
    const stabilizer = detector.createStabilizer({ requiredAgreements: 2 });
    assert.equal(stabilizer.observe(true), false);
    assert.equal(stabilizer.observe(true), true);
    assert.equal(stabilizer.observe(false), false);
    stabilizer.reset();
    assert.equal(stabilizer.observe(false), false);
});

test("color parsing follows WCAG luminance instead of OKLab lightness", () => {
    const black = detector.parseColor("rgb(0, 0, 0)");
    const white = detector.parseColor("rgb(255, 255, 255)");
    assert.equal(detector.relativeLuminance(black), 0);
    assert.equal(detector.relativeLuminance(white), 1);
    assert.equal(detector.parseColor("transparent").a, 0);
    assert.equal(detector.parseColor("rgb(0 0 0 / 25%)").a, 0.25);
    assert.equal(detector.parseColor("hsl(0, 0%, 0%)"), null);
});
