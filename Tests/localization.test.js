"use strict";

// Guards the Simplified Chinese UI copy. Safari shows these strings directly,
// so a stray English sentence regresses the localization without failing the
// behaviour tests.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const resourceDirectory = path.join(__dirname, "..", "Nightshift Extension", "Resources");
const read = (name) => fs.readFileSync(path.join(resourceDirectory, name), "utf8");
const hasChinese = (text) => /[\u4e00-\u9fff]/.test(text);

const uiPages = ["popup.html", "options.html"];
const uiScripts = ["popup.js", "options.js"];

test("extension pages declare Simplified Chinese and carry Chinese copy", () => {
    for (const page of uiPages) {
        const html = read(page);
        assert.match(html, /<html lang="zh-Hans">/, `${page} should declare zh-Hans`);
        const text = html.replace(/<script[\s\S]*?<\/script>/g, " ").replace(/<[^>]+>/g, " ");
        assert.ok(hasChinese(text), `${page} should contain Chinese UI text`);
    }
});

test("the three appearance choices are described in Chinese on both pages", () => {
    for (const page of uiPages) {
        const html = read(page);
        for (const label of ["始终浅色", "始终深色", "跟随系统"]) {
            assert.ok(html.includes(label), `${page} is missing ${label}`);
        }
    }
});

test("manifest metadata is localized", () => {
    const manifest = JSON.parse(read("manifest.json"));
    assert.ok(hasChinese(manifest.name), "manifest name should be Chinese");
    assert.ok(hasChinese(manifest.description), "manifest description should be Chinese");
    assert.ok(hasChinese(manifest.action.default_title), "toolbar title should be Chinese");
});

test("no English UI sentence survives in the popup or settings page", () => {
    const banned = [
        "Always Light",
        "Always Dark",
        "Enable on this website",
        "No website available",
        "Loading current website",
        "Uses the global appearance setting",
        "Your manual exclusions",
        "Auto-detected exclusions",
        "Copy public exclusions",
        "Search Nightshift list",
        "Search Dark Reader list",
        "Exclude website",
        "Enter a valid website address",
        "Website excluded",
        "No manual exclusions",
        "No matching entries",
        "Couldn't save",
        "Couldn't load settings",
        "Couldn't open settings",
    ];
    for (const file of [...uiPages, ...uiScripts]) {
        const content = read(file);
        for (const phrase of banned) {
            assert.equal(content.includes(phrase), false, `${file} still contains "${phrase}"`);
        }
    }
});

test("status and button copy are Chinese", () => {
    assert.ok(read("popup.js").includes("已保存"));
    assert.ok(read("options.js").includes("已保存"));
    assert.ok(read("options.js").includes("已排除该网站"));
    assert.ok(read("options.html").includes("排除网站"));
    assert.ok(read("background.js").includes("不支持的样式表地址。"));
});

test("the native shell is Chinese and declares Chinese as its localization", () => {
    const root = path.join(__dirname, "..");
    const contentView = fs.readFileSync(path.join(root, "Nightshift", "ContentView.swift"), "utf8");
    const appPlist = fs.readFileSync(path.join(root, "Nightshift", "Info.plist"), "utf8");
    const extensionPlist = fs.readFileSync(path.join(root, "Nightshift Extension", "Info.plist"), "utf8");

    assert.ok(contentView.includes("打开 Safari 扩展设置"));
    assert.ok(contentView.includes("无法打开 Safari 设置"));
    for (const phrase of ["Always Light", "Open Safari Extension Settings", "An unknown error occurred."]) {
        assert.equal(contentView.includes(phrase), false, `ContentView.swift still contains "${phrase}"`);
    }
    // Without a Chinese localization declaration AppKit keeps its standard
    // menu items (File, Edit, View…) in English.
    assert.match(appPlist, /<key>CFBundleDevelopmentRegion<\/key>\s*<string>zh-Hans<\/string>/);
    assert.match(appPlist, /<key>CFBundleLocalizations<\/key>\s*<array>\s*<string>zh-Hans<\/string>/);
    assert.ok(appPlist.includes("选择网站何时使用 Nightshift 的深色外观"));
    assert.ok(extensionPlist.includes("Nightshift 深色模式"));
    assert.ok(extensionPlist.includes("选择网站何时使用 Nightshift 的深色外观"));
});
