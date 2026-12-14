"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const knownSites = require("../Nightshift Extension/Resources/known-dark-sites.js");
const manualDarkSites = require("../Nightshift Extension/Resources/manual-dark-sites.js");

function createDocument(selectors = []) {
    return {
        querySelector(selector) {
            return selectors.includes(selector) ? {} : null;
        },
    };
}

test("known dark-by-default entries exclude a listed site", () => {
    assert.equal(knownSites.hasKnownDarkAppearance({ hostname: "photopea.com", pathname: "/editor" }, createDocument()), true);
    assert.equal(knownSites.hasKnownDarkAppearance({ hostname: "photopea.com.evil.example", pathname: "/" }, createDocument()), false);
});

test("imported and manual registries remain separate", () => {
    assert.equal(knownSites.IMPORTED_DARK_SITE_PATTERNS.includes("darkreader.org"), true);
    const fs = require("node:fs");
    const path = require("node:path");
    const lines = (file) => fs.readFileSync(path.join(__dirname, "..", file), "utf8")
        .split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !line.startsWith("#") && !line.startsWith("//"));
    assert.deepEqual(knownSites.IMPORTED_DARK_SITE_PATTERNS, lines("Vendor/DarkReader/dark-sites.config"));
    assert.deepEqual(knownSites.MANUAL_DARK_SITE_PATTERNS, lines("Config/manual-dark-sites.config"));
    assert.deepEqual(manualDarkSites.PATTERNS, lines("Config/manual-dark-sites.config"));
    assert.equal(knownSites.DARK_SITE_PATTERNS.includes("drive.google.com"), true);
});

test("manual Google Drive entry excludes Google Drive", () => {
    assert.equal(knownSites.hasKnownDarkAppearance({ hostname: "drive.google.com", pathname: "/drive/my-drive" }, createDocument()), true);
    assert.equal(knownSites.hasKnownDarkAppearance({ hostname: "drive.google.com.evil.example", pathname: "/" }, createDocument()), false);
    assert.equal(manualDarkSites.matches(new URL("https://drive.google.com/drive/my-drive")), true);
    assert.equal(manualDarkSites.matches(new URL("https://docs.google.com/document/d/example")), false);
});

test("known selector rules require the listed site marker", () => {
    const lightYoutube = createDocument();
    const darkYoutube = createDocument(["html[dark]"]);
    assert.equal(knownSites.hasKnownDarkAppearance({ hostname: "www.youtube.com", pathname: "/" }, lightYoutube), false);
    assert.equal(knownSites.hasKnownDarkAppearance({ hostname: "www.youtube.com", pathname: "/" }, darkYoutube), true);
});

test("unlisted dark-looking pages are not auto-detected", () => {
    assert.equal(knownSites.hasKnownDarkAppearance({ hostname: "example.com", pathname: "/" }, createDocument()), false);
});

test("Dark Reader site patterns preserve wildcard subdomains and paths", () => {
    assert.equal(knownSites.patternMatches("*.wikipedia.org", { hostname: "en.wikipedia.org", pathname: "/wiki/Dark_mode" }), true);
    assert.equal(knownSites.patternMatches("discord.com/app", { hostname: "discord.com", pathname: "/app" }), true);
    assert.equal(knownSites.patternMatches("discord.com/app", { hostname: "discord.com", pathname: "/login" }), false);
});

test("GitHub and every developer-maintained host ship in both generated registries", () => {
    for (const host of ["github.com", "facebook.com", "flymedia.us", "macrumors.com", "tasks.google.com", "x.com"]) {
        const url = new URL(`https://${host}/page`);
        assert.equal(manualDarkSites.matches(url), true, host);
        assert.equal(knownSites.hasKnownDarkAppearance(url, null), true, host);
        assert.equal(manualDarkSites.matches(new URL(`https://${host}.evil.example/`)), false);
    }
});

test("curated Nightshift master list ships public hosts without redundant or removed entries", () => {
    for (const host of ["app.clickup.com", "beta.keeweb.info", "bsky.app", "calendar.google.com", "chatgpt.com", "console.tailscale.com", "drive.google.com", "facebook.com", "flymedia.us", "github.com", "grok.com", "grokipedia.com", "instagram.com", "instapaper.com", "macrumors.com", "photos.google.com", "robinhood.com", "tasks.google.com", "teams.cloud.microsoft", "vault.bitwarden.com", "x.com"]) {
        assert.ok(manualDarkSites.PATTERNS.includes(host), host);
        assert.equal(manualDarkSites.matches(new URL(`https://${host}/`)), true);
    }
    assert.equal(manualDarkSites.matches(new URL("https://www.instagram.com/")), true);
    assert.equal(manualDarkSites.matches(new URL("https://www.facebook.com/")), true);
    for (const removed of ["4khdhub.one", "acermovies.fun", "cornellseven.com", "en.wikipedia.org", "fmhy.net", "www.facebook.com", "www.instagram.com", "www.samfriedman.art"]) {
        assert.equal(manualDarkSites.PATTERNS.includes(removed), false, removed);
    }
    assert.equal(knownSites.hasKnownDarkAppearance({ hostname: "en.wikipedia.org", pathname: "/wiki/Dark_mode" }, createDocument()), false);
    assert.equal(knownSites.hasKnownDarkAppearance({ hostname: "en.wikipedia.org", pathname: "/wiki/Dark_mode" }, createDocument(["html.skin-theme-clientpref-night"])), true);
    const { publicHost } = require("../Nightshift Extension/Resources/exclusion-export.js");
    assert.ok(manualDarkSites.PATTERNS.every((host) => publicHost(host) === host));
    assert.equal(manualDarkSites.matches("192.168.50.249:8000"), false);
    assert.equal(knownSites.staticSourceFor(new URL("https://chatgpt.com")), "Nightshift");
    assert.equal(knownSites.staticSourceFor(new URL("https://photopea.com")), "Dark Reader");
});
