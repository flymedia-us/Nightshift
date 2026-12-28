(function (globalScope) {
    "use strict";

    const MODES = Object.freeze({
        LIGHT: "light",
        DARK: "dark",
        SYSTEM: "system",
    });

    const DEFAULT_SETTINGS = Object.freeze({
        globalMode: MODES.SYSTEM,
        disabledSites: Object.freeze([]),
        autoDisabledSites: Object.freeze([]),
        enabledSites: Object.freeze([]),
        // Respect a page's own dark theme instead of trusting only the bundled
        // registry. Defaults on; a user or a rollback can turn it off per profile.
        nativeDetection: true,
    });

    function normalizeMode(value) {
        return Object.values(MODES).includes(value) ? value : DEFAULT_SETTINGS.globalMode;
    }

    function normalizeHost(value) {
        if (typeof value !== "string" || value.trim() === "") {
            return "";
        }

        const trimmed = value.trim();
        const candidate = trimmed.includes("://") ? trimmed : `https://${trimmed}`;

        try {
            const url = new URL(candidate);
            if (url.protocol !== "http:" && url.protocol !== "https:") {
                return "";
            }
            return url.host.toLowerCase();
        } catch {
            return "";
        }
    }

    function normalizeDisabledSites(value) {
        if (!Array.isArray(value)) {
            return [];
        }

        return [...new Set(value.map(normalizeHost).filter(Boolean))].sort();
    }

    function normalizeSettings(value = {}) {
        const candidate = value && typeof value === "object" ? value : {};

        return {
            globalMode: normalizeMode(candidate.globalMode),
            disabledSites: normalizeDisabledSites(candidate.disabledSites),
            autoDisabledSites: normalizeDisabledSites(candidate.autoDisabledSites),
            enabledSites: normalizeDisabledSites(candidate.enabledSites),
            // An upgrade must not silently disable detection for profiles saved
            // before the key existed, so only an explicit false turns it off.
            nativeDetection: candidate.nativeDetection !== false,
        };
    }

    function isSiteDisabled(settings, host) {
        const normalizedSettings = normalizeSettings(settings);
        const normalizedHost = normalizeHost(host);
        return normalizedHost !== "" && (
            normalizedSettings.disabledSites.includes(normalizedHost) ||
            (normalizedSettings.autoDisabledSites.includes(normalizedHost) && !normalizedSettings.enabledSites.includes(normalizedHost))
        );
    }

    // Apply one intent to the latest settings, never a tab's stale snapshot.
    function applyChange(value, change) {
        const settings = normalizeSettings(value);
        if (change?.type === "setGlobalMode") {
            settings.globalMode = normalizeMode(change.mode);
            return settings;
        }
        if (change?.type === "setNativeDetection") {
            settings.nativeDetection = change.enabled !== false;
            return settings;
        }
        const host = normalizeHost(change?.host);
        if (!host) throw new Error("Invalid website address");
        const setMembership = (key, included) => {
            settings[key] = normalizeDisabledSites([
                ...settings[key].filter((site) => site !== host),
                ...(included ? [host] : []),
            ]);
        };
        switch (change.type) {
        case "resetSiteOverride":
            setMembership("enabledSites", false);
            break;
        case "setSiteEnabled":
            setMembership("disabledSites", change.enabled !== true);
            setMembership("enabledSites", change.enabled === true);
            break;
        case "setAutoDisabled":
            // A delayed detector must never undo an explicit user override.
            setMembership("autoDisabledSites", change.excluded === true && !settings.enabledSites.includes(host));
            break;
        case "removeExcludedSite":
            setMembership("disabledSites", false);
            setMembership("autoDisabledSites", false);
            setMembership("enabledSites", true);
            break;
        default:
            throw new Error("Unknown settings change");
        }
        return settings;
    }

    function shouldApply(settings, host, systemIsDark) {
        const normalizedSettings = normalizeSettings(settings);

        if (isSiteDisabled(normalizedSettings, host)) {
            return false;
        }

        switch (normalizedSettings.globalMode) {
        case MODES.DARK:
            return true;
        case MODES.SYSTEM:
            return systemIsDark === true;
        case MODES.LIGHT:
        default:
            return false;
        }
    }

    const api = Object.freeze({
        applyChange,
        DEFAULT_SETTINGS,
        MODES,
        isSiteDisabled,
        normalizeDisabledSites,
        normalizeHost,
        normalizeMode,
        normalizeSettings,
        shouldApply,
    });

    globalScope.NightshiftThemePolicy = api;

    if (typeof module === "object" && module.exports) {
        module.exports = api;
    }
}(typeof globalThis === "undefined" ? this : globalThis));
