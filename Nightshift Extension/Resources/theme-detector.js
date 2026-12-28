(function (globalScope) {
    "use strict";

    // Five decision states describe why a page does or does not receive
    // Nightshift's dynamic theme. Only a page that is not natively dark is
    // eligible for the engine.
    const STATES = Object.freeze({
        NATIVE_DARK: "native-dark",
        NEEDS_DARK: "needs-dark",
        MIXED_OR_UNKNOWN: "mixed-or-unknown",
        USER_FORCED_DARK: "user-forced-dark",
        USER_DISABLED: "user-disabled",
    });

    const DARK_CLASS_NAMES = /^(dark|dark-mode|dark-theme|theme-dark|night|night-mode|night-theme|is-dark)$/;
    const LIGHT_CLASS_NAMES = /^(light|light-mode|light-theme|theme-light|day|day-mode|is-light)$/;
    const THEME_ATTRIBUTES = Object.freeze([
        "data-theme",
        "data-color-mode",
        "data-bs-theme",
        "data-mode",
        "theme",
        "color-mode",
    ]);
    const DARK_ATTRIBUTE_VALUES = Object.freeze(["dark", "night", "black", "dim", "midnight"]);
    const LIGHT_ATTRIBUTE_VALUES = Object.freeze(["light", "day", "white", "bright"]);

    // Elements that paint media rather than a surface. Their background color
    // says nothing about the surrounding theme, and Nightshift preserves their
    // pixels anyway.
    const MEDIA_TAGS = Object.freeze(["IMG", "PICTURE", "VIDEO", "CANVAS", "SVG", "IFRAME", "OBJECT", "EMBED"]);
    // Nightshift and Dark Reader own these nodes; sampling them would let the
    // extension's own dark styling masquerade as a native dark theme.
    const ACTIVE_ATTRIBUTE = "data-nightshift-active";
    const EXTENSION_OWNED = `[class*="darkreader"], style[class*="darkreader"], [${ACTIVE_ATTRIBUTE}]`;

    const DARK_SURFACE_LUMINANCE = 0.18;
    const LIGHT_SURFACE_LUMINANCE = 0.5;
    // Sampling alone may only suppress the engine when nearly the whole visible
    // viewport is dark. A single light panel is a mixed layout, not dark mode.
    const CONFIDENT_DARK_SHARE = 0.85;

    function clampChannel(value) {
        return Math.min(255, Math.max(0, Math.round(value)));
    }

    function parseColor(value) {
        if (typeof value !== "string") return null;
        const text = value.trim().toLowerCase();
        if (text === "" || text === "none") return null;
        if (text === "transparent") return { r: 0, g: 0, b: 0, a: 0 };
        const match = text.match(/^rgba?\(([^)]*)\)$/);
        if (!match) return null;
        const parts = match[1].split(/[\s,/]+/).filter(Boolean);
        if (parts.length < 3) return null;
        const channels = parts.slice(0, 3).map((part) => {
            const number = Number.parseFloat(part);
            if (!Number.isFinite(number)) return null;
            return clampChannel(part.endsWith("%") ? (number / 100) * 255 : number);
        });
        if (channels.some((channel) => channel === null)) return null;
        let alpha = 1;
        if (parts.length > 3) {
            const number = Number.parseFloat(parts[3]);
            if (Number.isFinite(number)) alpha = parts[3].endsWith("%") ? number / 100 : number;
        }
        return {
            r: channels[0],
            g: channels[1],
            b: channels[2],
            a: Math.min(1, Math.max(0, alpha)),
        };
    }

    // WCAG relative luminance. Deliberately not OKLab lightness: contrast and
    // "is this surface dark" must follow the same perceptual reference the
    // accessibility tests use.
    function relativeLuminance(color) {
        const linear = [color.r, color.g, color.b].map((channel) => {
            const value = channel / 255;
            return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
    }

    function classNamesOf(element) {
        if (element === null || typeof element !== "object") return [];
        if (typeof element.className === "string") return element.className.split(/\s+/).filter(Boolean);
        const list = element.classList;
        if (list && typeof list[Symbol.iterator] === "function") return [...list];
        if (list && typeof list.length === "number") return Array.from(list);
        return [];
    }

    // Tier 1: the page states its own theme in markup. This is strong evidence
    // because it does not depend on rendering, timing, or Nightshift's styles.
    function markupVerdict(context) {
        const document = context.document;
        const elements = [document?.documentElement, document?.body].filter(Boolean);
        for (const element of elements) {
            for (const name of classNamesOf(element)) {
                const normalized = String(name).toLowerCase();
                if (DARK_CLASS_NAMES.test(normalized)) return { verdict: true, reason: `class:${normalized}` };
                if (LIGHT_CLASS_NAMES.test(normalized)) return { verdict: false, reason: `class:${normalized}` };
            }
            for (const attribute of THEME_ATTRIBUTES) {
                const raw = typeof element.getAttribute === "function" ? element.getAttribute(attribute) : null;
                if (typeof raw !== "string") continue;
                const normalized = raw.toLowerCase().trim();
                if (DARK_ATTRIBUTE_VALUES.includes(normalized)) return { verdict: true, reason: `${attribute}=${normalized}` };
                if (LIGHT_ATTRIBUTE_VALUES.includes(normalized)) return { verdict: false, reason: `${attribute}=${normalized}` };
            }
        }

        const meta = typeof document?.querySelector === "function"
            ? document.querySelector('meta[name="color-scheme"]')
            : null;
        const content = String(meta?.content ?? "").toLowerCase().trim();
        if (content !== "") {
            const values = content.split(/[\s,]+/).filter(Boolean);
            const declaresDark = values.includes("dark");
            const declaresLight = values.includes("light");
            if (declaresDark && !declaresLight) return { verdict: true, reason: "meta:color-scheme=dark" };
            if (declaresLight && !declaresDark) return { verdict: false, reason: "meta:color-scheme=light" };
            // "light dark" defers to the system appearance; that is not a
            // statement about the page's current theme.
        }
        return null;
    }

    // Tier 2: the compatibility registry. These selectors come from the vendored
    // Dark Reader detector hints, so they describe markup, not rendered color.
    function registryVerdict(context) {
        const { location, knownDarkSites, document } = context;
        if (!knownDarkSites || typeof knownDarkSites.patternMatches !== "function") return null;
        const matches = (patterns) => Array.isArray(patterns) && patterns.some((pattern) => {
            try {
                return knownDarkSites.patternMatches(pattern, location) === true;
            } catch {
                return false;
            }
        });

        if (matches(knownDarkSites.NO_DARK_THEME_PATTERNS)) {
            return { verdict: false, reason: "detector-hints:no-dark-theme" };
        }
        if (matches(knownDarkSites.SYSTEM_THEME_PATTERNS)) {
            return { verdict: context.systemIsDark === true, reason: "detector-hints:system-theme" };
        }
        const activeRule = typeof knownDarkSites.activeRuleFor === "function"
            ? knownDarkSites.activeRuleFor(location, document) === true
            : false;
        if (activeRule) return { verdict: true, reason: "detector-hints:active-rule" };
        return null;
    }

    // Tier 3: the page's computed color-scheme declaration.
    function computedSchemeVerdict(context) {
        const window = context.window;
        if (typeof window?.getComputedStyle !== "function") return null;
        const root = context.document?.documentElement;
        if (!root) return null;
        // Nightshift's own stylesheet declares `color-scheme: dark` on the
        // marked root, so on a marked document the computed value can be the
        // extension's declaration instead of the page's.
        if (typeof root.getAttribute === "function" && root.getAttribute(ACTIVE_ATTRIBUTE) !== null) return null;
        const style = window.getComputedStyle(root);
        const scheme = String(style?.colorScheme ?? "").toLowerCase().trim();
        if (scheme === "") return null;
        const values = scheme.split(/\s+/);
        if (values.includes("dark") && !values.includes("light")) return { verdict: true, reason: "style:color-scheme=dark" };
        if (values.includes("light") && !values.includes("dark")) return { verdict: false, reason: "style:color-scheme=light" };
        return null;
    }

    function isExtensionOwned(element) {
        if (typeof element?.closest !== "function") return false;
        try {
            return element.closest(EXTENSION_OWNED) !== null;
        } catch {
            return false;
        }
    }

    function samplingPoints(window) {
        const width = Math.max(1, Math.round(window?.innerWidth ?? 0));
        const height = Math.max(1, Math.round(window?.innerHeight ?? 0));
        const columns = Math.min(4, Math.max(1, Math.ceil(width / 320)));
        const rows = Math.min(4, Math.max(1, Math.ceil(height / 320)));
        const points = [];
        for (let row = 0; row < rows; row += 1) {
            for (let column = 0; column < columns; column += 1) {
                points.push({
                    x: ((column + 0.5) * width) / columns,
                    y: ((row + 0.5) * height) / rows,
                });
            }
        }
        return points;
    }

    // Walk ancestors until an opaque background is found. A transparent card
    // inherits the surface behind it, so the parent chain is the honest answer.
    function effectiveBackground(element, window, fallback) {
        let current = element;
        let depth = 0;
        while (current && depth < 24) {
            const style = window.getComputedStyle(current);
            const color = parseColor(style?.backgroundColor);
            if (color && color.a >= 0.5) return color;
            current = current.parentElement;
            depth += 1;
        }
        return fallback;
    }

    // Tier 4: sample the visible viewport. Only used when no declaration or
    // registry rule answered, and only while Nightshift's own theme is off so
    // the sampled colors are the site's, not the engine's.
    function samplingVerdict(context) {
        const { document, window } = context;
        if (typeof document?.elementFromPoint !== "function") return null;
        if (typeof window?.getComputedStyle !== "function") return null;
        const root = document.documentElement;
        if (!root) return null;

        const canvas = effectiveBackground(root, window, { r: 255, g: 255, b: 255, a: 1 });
        let dark = 0;
        let light = 0;
        for (const point of samplingPoints(window)) {
            let element = null;
            try {
                element = document.elementFromPoint(point.x, point.y);
            } catch {
                element = null;
            }
            if (!element || MEDIA_TAGS.includes(element.tagName) || isExtensionOwned(element)) continue;
            const background = effectiveBackground(element, window, canvas);
            const luminance = relativeLuminance(background);
            if (luminance <= DARK_SURFACE_LUMINANCE) dark += 1;
            else if (luminance >= LIGHT_SURFACE_LUMINANCE) light += 1;
        }

        const total = dark + light;
        if (total === 0) return null;
        const share = dark / total;
        if (share >= CONFIDENT_DARK_SHARE) return { verdict: true, reason: `sampling:dark:${dark}/${total}` };
        return { verdict: false, reason: `sampling:light:${light}/${total}` };
    }

    function assess(context = {}) {
        const signals = [];
        // Live-style tiers cannot be trusted while the engine is applied: its
        // own rules would answer for the page.
        const engineActive = context.engineActive === true;
        const tiers = engineActive
            ? [registryVerdict]
            : [registryVerdict, computedSchemeVerdict, samplingVerdict];

        for (const tier of [markupVerdict, ...tiers]) {
            const result = tier(context);
            if (result === null || result === undefined) continue;
            signals.push(result);
            // Strongest evidence decides; lower tiers are not consulted so a
            // dark section cannot outvote an explicit light declaration.
            return {
                nativeDark: result.verdict === true,
                confidence: result.reason.startsWith("sampling") ? "medium" : "high",
                decidedBy: result.reason,
                signals,
                engineActive,
            };
        }

        return {
            nativeDark: false,
            confidence: "none",
            decidedBy: "",
            signals,
            engineActive,
        };
    }

    function decide({ settings, host, assessment } = {}) {
        const normalizedHost = typeof host === "string" ? host.toLowerCase() : "";
        const enabled = Array.isArray(settings?.enabledSites) && settings.enabledSites.includes(normalizedHost);
        const disabled = Array.isArray(settings?.disabledSites) && settings.disabledSites.includes(normalizedHost);
        if (enabled) return { state: STATES.USER_FORCED_DARK, reason: "user:enabled-site" };
        if (disabled) return { state: STATES.USER_DISABLED, reason: "user:disabled-site" };
        if (assessment?.nativeDark === true) return { state: STATES.NATIVE_DARK, reason: assessment.decidedBy };
        // No evidence at all is "unknown", but the engine still runs: Nightshift's
        // contract is to darken ordinary pages, and only positive native-dark
        // evidence may suppress it.
        if (assessment?.confidence === "none") return { state: STATES.MIXED_OR_UNKNOWN, reason: "no-signal" };
        return { state: STATES.NEEDS_DARK, reason: assessment?.decidedBy ?? "not-native-dark" };
    }

    function shouldDarken(state) {
        return state !== STATES.NATIVE_DARK && state !== STATES.USER_DISABLED;
    }

    // Weak, sampling-derived verdicts can flicker while a page paints. Require
    // the same answer twice before acting on them; strong markup or registry
    // evidence is applied at once.
    function createStabilizer({ requiredAgreements = 2 } = {}) {
        let candidate = null;
        let agreements = 0;
        return {
            observe(value) {
                if (value === candidate) agreements += 1;
                else {
                    candidate = value;
                    agreements = 1;
                }
                return agreements >= requiredAgreements;
            },
            reset() {
                candidate = null;
                agreements = 0;
            },
            get pending() {
                return candidate;
            },
        };
    }

    const api = Object.freeze({
        CONFIDENT_DARK_SHARE,
        DARK_SURFACE_LUMINANCE,
        LIGHT_SURFACE_LUMINANCE,
        STATES,
        assess,
        createStabilizer,
        decide,
        parseColor,
        relativeLuminance,
        shouldDarken,
    });

    globalScope.NightshiftThemeDetector = api;

    if (typeof module === "object" && module.exports) {
        module.exports = api;
    }
}(typeof globalThis === "undefined" ? this : globalThis));
