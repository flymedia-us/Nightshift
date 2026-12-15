(function (globalScope) {
    "use strict";

    // GENERATED DATA: run npm run generate:dark-sites after updating
    // Config/manual-dark-sites.config.
    const patterns = Object.freeze([
    "app.clickup.com",
    "beta.keeweb.info",
    "bsky.app",
    "calendar.google.com",
    "chatgpt.com",
    "console.tailscale.com",
    "drive.google.com",
    "facebook.com",
    "flymedia.us",
    "github.com",
    "grok.com",
    "grokipedia.com",
    "instagram.com",
    "instapaper.com",
    "macrumors.com",
    "photos.google.com",
    "robinhood.com",
    "tasks.google.com",
    "teams.cloud.microsoft",
    "vault.bitwarden.com",
    "x.com"
]);
    const api = Object.freeze({
        PATTERNS: patterns,
        matches(value) {
            const host = String(value?.hostname || value?.host || value || "")
                .toLowerCase()
                .replace(/^https?:\/\//, "")
                .split(/[/?#]/, 1)[0]
                .replace(/:\d+$/, "")
                .replace(/\.$/, "");
            return patterns.some((pattern) => host === pattern || host.endsWith(`.${pattern}`));
        },
    });
    globalScope.NightshiftManualDarkSites = api;
    if (typeof module === "object" && module.exports) module.exports = api;
}(typeof globalThis === "undefined" ? this : globalThis));
