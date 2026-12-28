(function () {
    "use strict";

    // Safari runs this file once per registered copy of the extension, so an
    // install that exists both in /Applications and as a build product starts
    // two instances in the same document. Each keeps its own settings snapshot,
    // so they can disagree about the site and toggle the active marker against
    // each other, which strobes the page. The first instance owns the document.
    // The flag is a property of this content world, which is created per
    // document, so a navigation always begins with a fresh owner and a copy that
    // leaves early can never strand a page.
    if (globalThis.NightshiftContentOwnsDocument === true) {
        return;
    }
    globalThis.NightshiftContentOwnsDocument = true;

    const extensionAPI = globalThis.browser ?? globalThis.chrome;
    const policy = globalThis.NightshiftThemePolicy;
    const settingsStore = globalThis.NightshiftSettingsStore;
    const knownDarkSites = globalThis.NightshiftKnownDarkSites;
    const manualDarkSites = globalThis.NightshiftManualDarkSites;
    const themeEngine = globalThis.NightshiftThemeEngine;
    const detector = globalThis.NightshiftThemeDetector;
    const systemAppearance = window.matchMedia("(prefers-color-scheme: dark)");
    const GOOGLE_DOCS_HOST = "docs.google.com";
    // Markers Nightshift writes on the root while it applies its theme.
    const ACTIVE_ATTRIBUTE = "data-nightshift-active";
    const GOOGLE_DOCS_ATTRIBUTE = "data-nightshift-google-docs";
    const OWN_ATTRIBUTES = Object.freeze([ACTIVE_ATTRIBUTE, GOOGLE_DOCS_ATTRIBUTE]);
    // Sites commonly apply their saved theme one frame after first paint. Let a
    // burst of mutations settle before deciding, so the engine cannot flash on
    // and off while the page is still declaring itself.
    const APPEARANCE_SETTLE_MILLISECONDS = 400;
    // Sampling-based verdicts may need a second observation before they are
    // trusted enough to persist. Retry a bounded number of times rather than
    // polling a page that never stops repainting.
    const STABILITY_RETRY_LIMIT = 3;

    let settings = policy.normalizeSettings(policy.DEFAULT_SETTINGS);
    let settingsLoaded = false;
    let tabHost = "";
    let tabURL = "";
    let isSavingAutoExclusion = false;
    let settleTimer = null;
    let stabilityRetries = 0;
    // Set when the profile store accepted a write but did not reflect it. The
    // intent is retried on the next real settings change, never in a loop.
    let unpersistedExclusion = null;
    let assessment = null;
    let assessmentDirty = true;
    // Declared before the first applyTheme() call, which already tries to
    // attach observers while <body> may not exist yet.
    const observedThemeTargets = new WeakSet();
    const stabilizer = typeof detector?.createStabilizer === "function"
        ? detector.createStabilizer({ requiredAgreements: 2 })
        : null;

    function isGoogleDocsHost() {
        return policy.normalizeHost(window.location.host) === GOOGLE_DOCS_HOST;
    }

    function engineIsActive() {
        return typeof themeEngine?.isActive === "function" && themeEngine.isActive() === true;
    }

    // Registry selector hits are the behaviour Nightshift shipped with. They
    // stay active whether or not the new detector is switched on.
    function registryDetectedDarkAppearance() {
        return knownDarkSites?.activeRuleFor(window.location, document) === true;
    }

    function computeAssessment() {
        if (isGoogleDocsHost() || settings.nativeDetection === false) return null;
        if (typeof detector?.assess !== "function") return null;

        const result = detector.assess({
            document,
            window,
            location: window.location,
            knownDarkSites,
            systemIsDark: systemAppearance.matches,
            engineActive: engineIsActive(),
        });
        if (!result) return null;

        // A sampling-only verdict is the one signal that can flip while a page
        // paints. Suppressing the engine immediately is the safe direction (it
        // prevents double-darkening); persisting the exclusion waits for the
        // verdict to repeat.
        if (result.confidence === "medium" && stabilizer) {
            if (!stabilizer.observe(result.nativeDark)) {
                if (stabilityRetries < STABILITY_RETRY_LIMIT) {
                    stabilityRetries += 1;
                    scheduleAppearanceCheck();
                }
                return { ...result, provisional: true };
            }
        } else {
            stabilizer?.reset();
        }
        stabilityRetries = 0;
        return result;
    }

    function currentAssessment() {
        if (assessmentDirty) {
            assessment = computeAssessment();
            assessmentDirty = false;
        }
        return assessment;
    }

    function hasDetectedDarkAppearance() {
        if (isGoogleDocsHost()) return false;
        if (settings.nativeDetection === false || typeof detector?.assess !== "function") {
            return registryDetectedDarkAppearance();
        }
        // assess() runs the registry tier itself, so the active rule is read
        // once per pass instead of once here and again inside the assessment.
        return currentAssessment()?.nativeDark === true;
    }

    function hasStaticExclusion() {
        return !isGoogleDocsHost() && (manualDarkSites?.matches(window.location) === true ||
            Boolean(knownDarkSites?.staticSourceFor(window.location)));
    }

    function evaluatePageExclusion() {
        const host = policy.normalizeHost(window.location.host);
        if (!host || isGoogleDocsHost() || settings.enabledSites.includes(host)) {
            return { staticExcluded: false, detected: false };
        }
        const staticExcluded = hasStaticExclusion();
        return {
            staticExcluded,
            detected: !staticExcluded && hasDetectedDarkAppearance(),
        };
    }

    function effectiveSettings(pageExclusion = evaluatePageExclusion()) {
        const host = policy.normalizeHost(window.location.host);
        // Stored detections describe the last visit. Re-evaluate this page's
        // exact path and theme marker so stale caches cannot exclude light pages.
        const autoDisabledSites = settings.autoDisabledSites.filter((site) => site !== host && site !== GOOGLE_DOCS_HOST);
        if (!host || isGoogleDocsHost() || settings.enabledSites.includes(host) || !(pageExclusion.staticExcluded || pageExclusion.detected)) {
            return { ...settings, autoDisabledSites };
        }

        return {
            ...settings,
            autoDisabledSites: [...new Set([...autoDisabledSites, host])],
        };
    }

    function applyTheme(pageExclusion) {
        // <body> arrives after document_start on most pages; pick it up before
        // deciding so later theme markers on it are observed too.
        observeThemeTargets();
        const root = document.documentElement;
        if (!root) {
            return;
        }

        // Scope the Docs/Sheets canvas contrast fix to this exact host. Other
        // media and background images retain the dynamic engine's preservation.
        root.toggleAttribute(GOOGLE_DOCS_ATTRIBUTE, isGoogleDocsHost());
        let parentExcluded = policy.isSiteDisabled(settings, tabHost);
        if (tabHost && tabHost !== GOOGLE_DOCS_HOST && !settings.enabledSites.includes(tabHost)) {
            try {
                const parentLocation = new URL(tabURL || `https://${tabHost}/`);
                parentExcluded ||= manualDarkSites?.matches(parentLocation) === true || Boolean(knownDarkSites?.staticSourceFor(parentLocation));
            } catch { /* Ignore an unavailable embedding tab URL. */ }
        }
        const active = !(tabHost !== policy.normalizeHost(window.location.host) && parentExcluded) &&
            policy.shouldApply(effectiveSettings(pageExclusion), window.location.host, systemAppearance.matches);
        root.toggleAttribute(ACTIVE_ATTRIBUTE, active);
        themeEngine.setActive(active);
    }

    function updateSettings(value) {
        if (value.tabHost) tabHost = value.tabHost;
        if (value.tabURL) tabURL = value.tabURL;
        settings = policy.normalizeSettings(value);
        settingsLoaded = true;
        assessmentDirty = true;
        unpersistedExclusion = null;
        stabilizer?.reset();
        stabilityRetries = 0;
        if (document.readyState === "loading" || !policy.normalizeHost(window.location.host)) {
            applyTheme();
        } else {
            applyKnownDarkSiteExclusion();
        }
    }

    function handleStorageChange(changes, areaName) {
        if (areaName !== "local") {
            return;
        }
        if (!Object.keys(policy.DEFAULT_SETTINGS).some((key) => key in changes)) return;

        updateSettings({
            globalMode: "globalMode" in changes ? changes.globalMode.newValue : settings.globalMode,
            disabledSites: "disabledSites" in changes ? changes.disabledSites.newValue : settings.disabledSites,
            autoDisabledSites: "autoDisabledSites" in changes ? changes.autoDisabledSites.newValue : settings.autoDisabledSites,
            enabledSites: "enabledSites" in changes ? changes.enabledSites.newValue : settings.enabledSites,
            nativeDetection: "nativeDetection" in changes ? changes.nativeDetection.newValue : settings.nativeDetection,
        });
    }

    function scheduleAppearanceCheck() {
        if (settleTimer !== null) clearTimeout(settleTimer);
        settleTimer = setTimeout(() => {
            settleTimer = null;
            applyKnownDarkSiteExclusion();
        }, APPEARANCE_SETTLE_MILLISECONDS);
    }

    function applyKnownDarkSiteExclusion() {
        const host = policy.normalizeHost(window.location.host);
        if (!settingsLoaded || document.readyState === "loading" || !host) return;
        assessmentDirty = true;
        const pageExclusion = evaluatePageExclusion();
        applyTheme(pageExclusion);
        if (isSavingAutoExclusion) return;
        const detected = !pageExclusion.staticExcluded && !settings.enabledSites.includes(host) &&
            pageExclusion.detected && currentAssessment()?.provisional !== true;
        if (detected === settings.autoDisabledSites.includes(host)) return;
        if (unpersistedExclusion?.host === host && unpersistedExclusion.excluded === detected) return;

        isSavingAutoExclusion = true;
        let succeeded = false;
        settingsStore.update({ type: "setAutoDisabled", host, excluded: detected })
            .then((saved) => {
                settings = policy.normalizeSettings(saved);
                succeeded = true;
                // A store that answers without applying the intent would make the
                // reconciliation below run forever; record it and stop trying.
                if (settings.autoDisabledSites.includes(host) !== detected) {
                    unpersistedExclusion = { host, excluded: detected };
                }
                applyTheme();
            })
            .catch((error) => console.error("Nightshift couldn't save its detected exclusion.", error))
            .finally(() => {
                isSavingAutoExclusion = false;
                // A theme marker can change while the native write is in flight.
                // Reconcile after a successful write; failures retry on a later event.
                if (succeeded) applyKnownDarkSiteExclusion();
            });
    }

    applyTheme();

    settingsStore
        .load()
        .then(updateSettings)
        .catch((error) => console.error("Nightshift couldn't load its settings.", error));

    extensionAPI.storage.onChanged.addListener(handleStorageChange);

    // A page restored from Safari's back/forward cache may have missed events.
    window.addEventListener("pageshow", (event) => {
        if (event.persisted) settingsStore.load().then(updateSettings)
            .catch((error) => console.error("Nightshift couldn't reload its preferences.", error));
    });

    // Check after page CSS is available so theme markers can be read without
    // inspecting arbitrary rendered colors.
    window.addEventListener("DOMContentLoaded", applyKnownDarkSiteExclusion, { once: true });
    window.addEventListener("load", applyKnownDarkSiteExclusion, { once: true });

    // Page-level theme markers use site-specific attribute names (YouTube's
    // <html dark>, for example), so root and body attributes are observed
    // unfiltered except for Nightshift's own markers: writing those back into
    // scheduleAppearanceCheck() would make every application queue the next
    // one, and a duplicated instance could keep that cycle running forever.
    // The settle timer keeps the remaining traffic from costing an assessment
    // per mutation; head is watched separately for color-scheme declarations.
    // document_start runs before <body> and <head> exist, so targets are
    // attached whenever they appear. Observing only at startup would miss a
    // theme marker that a single-page app adds to <body> after load.
    function reportsPageEvidence(records) {
        return records.some((record) => !OWN_ATTRIBUTES.includes(record.attributeName));
    }

    function observeThemeTargets() {
        if (typeof MutationObserver !== "function") {
            return;
        }
        const targets = [
            { element: document.documentElement, options: { attributes: true }, skipOwnWrites: true },
            { element: document.body, options: { attributes: true }, skipOwnWrites: true },
            {
                element: document.head,
                options: { childList: true, subtree: true, attributes: true, attributeFilter: ["content"] },
                skipOwnWrites: false,
            },
        ];
        for (const { element, options, skipOwnWrites } of targets) {
            if (!element || observedThemeTargets.has(element)) {
                continue;
            }
            observedThemeTargets.add(element);
            const callback = skipOwnWrites
                ? (records) => {
                    if (reportsPageEvidence(records)) scheduleAppearanceCheck();
                }
                : scheduleAppearanceCheck;
            new MutationObserver(callback).observe(element, options);
        }
    }

    observeThemeTargets();
    window.addEventListener("DOMContentLoaded", observeThemeTargets, { once: true });

    // Route changes inside a single-page app do not always mutate attributes on
    // the root, but they do replace the visible theme.
    window.addEventListener("popstate", scheduleAppearanceCheck);
    window.addEventListener("hashchange", scheduleAppearanceCheck);

    if (typeof systemAppearance.addEventListener === "function") {
        systemAppearance.addEventListener("change", () => {
            assessmentDirty = true;
            applyTheme();
            scheduleAppearanceCheck();
        });
    } else {
        systemAppearance.addListener(() => {
            assessmentDirty = true;
            applyTheme();
            scheduleAppearanceCheck();
        });
    }
}());
