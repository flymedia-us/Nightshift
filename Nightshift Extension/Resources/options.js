(function () {
    "use strict";

    const extensionAPI = globalThis.browser ?? globalThis.chrome;
    const policy = globalThis.NightshiftThemePolicy;
    const settingsStore = globalThis.NightshiftSettingsStore;
    const registry = globalThis.NightshiftKnownDarkSites;
    const exporter = globalThis.NightshiftExclusionExport;
    const form = document.querySelector("#add-excluded-site");
    const hostInput = document.querySelector("#excluded-site-host");
    const status = document.querySelector("#form-status");
    const appearanceStatus = document.querySelector("#appearance-status");
    const modeInputs = [...document.querySelectorAll('input[name="global-mode"]')];
    let settings = policy.normalizeSettings(policy.DEFAULT_SETTINGS);

    function setStatus(message, target = status) { target.textContent = message; }

    function save(change, message = "已保存", target = status) {
        return settingsStore.update(change).then((savedSettings) => {
            settings = savedSettings;
            render();
            setStatus(message, target);
        });
    }

    function remove(host) {
        save({ type: "removeExcludedSite", host }, "已移除网站").catch((error) => setStatus(`保存失败：${error.message}`));
    }

    function renderSites(selector, sites, emptyText, action) {
        const list = document.querySelector(selector);
        list.replaceChildren();
        if (sites.length === 0) {
            const empty = document.createElement("li");
            empty.className = "empty";
            empty.textContent = emptyText;
            list.append(empty);
            return;
        }
        for (const host of sites) {
            const item = document.createElement("li");
            item.className = "site";
            const name = document.createElement("span");
            name.className = "site-name";
            name.textContent = host;
            name.title = host;
            item.append(name);
            if (action) {
                const button = document.createElement("button");
                button.className = action.className ?? "secondary";
                button.type = "button";
                button.textContent = action.label;
                button.setAttribute("aria-label", action.description(host));
                button.addEventListener("click", () => action.run(host));
                item.append(button);
            }
            list.append(item);
        }
    }

    function render() {
        // This page is extension UI, so website content scripts never theme it.
        // Explicit modes must override macOS; System keeps the live OS scheme.
        document.documentElement.style.colorScheme = settings.globalMode === policy.MODES.SYSTEM
            ? "light dark" : settings.globalMode === policy.MODES.DARK ? "dark" : "light";
        for (const input of modeInputs) input.checked = input.value === settings.globalMode;
        renderSites("#excluded-sites", settings.disabledSites, "没有手动排除", {
            label: "移除", description: (host) => `从排除列表中移除 ${host}`, run: remove,
        });
        const detected = settings.autoDisabledSites.filter((host) => host !== "docs.google.com" &&
            !settings.disabledSites.includes(host) && !settings.enabledSites.includes(host) && !registry.isRegistryHost(host));
        document.querySelector("#detected-count").textContent = `(${detected.length})`;
        renderSites("#detected-sites", detected, "没有自动检测到的排除", {
            label: "取消排除", description: (host) => `取消对 ${host} 的排除`, className: "quiet", run: remove,
        });
        document.querySelector("#override-count").textContent = `(${settings.enabledSites.length})`;
        renderSites("#enabled-sites", settings.enabledSites, "没有单独启用的网站", {
            label: "恢复自动规则", description: (host) => `让 ${host} 恢复自动规则`,
            run: (host) => save({ type: "resetSiteOverride", host }, "已恢复自动规则")
                .catch((error) => setStatus(`保存失败：${error.message}`)),
        });
        document.querySelector("#exclusion-export").value = exporter.publicManualSites(settings).join("\n");
    }

    function setupRegistry(prefix, patterns) {
        const sorted = [...patterns].sort();
        const details = document.querySelector(`#${prefix}-registry`);
        const search = document.querySelector(`#${prefix}-search`);
        document.querySelector(`#${prefix}-count`).textContent = `(${sorted.length})`;
        const refresh = () => renderSites(`#${prefix}-sites`, sorted.filter((host) => host.includes(search.value.trim().toLowerCase())), "没有匹配的条目");
        details.addEventListener("toggle", () => { if (details.open) refresh(); });
        search.addEventListener("input", refresh);
    }
    setupRegistry("nightshift", registry.MANUAL_DARK_SITE_PATTERNS);
    setupRegistry("dark-reader", registry.IMPORTED_DARK_SITE_PATTERNS);

    for (const input of modeInputs) {
        input.addEventListener("change", () => {
            if (!input.checked) return;
            save({ type: "setGlobalMode", mode: input.value }, "已保存", appearanceStatus)
                .catch((error) => {
                    for (const mode of modeInputs) mode.checked = mode.value === settings.globalMode;
                    setStatus(`保存失败：${error.message}`, appearanceStatus);
                });
        });
    }

    document.querySelector("#copy-exclusions").addEventListener("click", async () => {
        const output = document.querySelector("#exclusion-export");
        try {
            await navigator.clipboard.writeText(output.value);
            setStatus("已复制公开排除项，未提交任何内容。");
        } catch {
            output.focus();
            output.select();
            setStatus("请手动选中并复制上方的公开排除项。");
        }
    });

    form.addEventListener("submit", (event) => {
        event.preventDefault();
        const host = policy.normalizeHost(hostInput.value);
        if (!host) {
            setStatus("请输入有效的网站地址");
            hostInput.focus();
            return;
        }
        const entered = hostInput.value;
        save({ type: "setSiteEnabled", host, enabled: false }, "已排除该网站")
            .then(() => { if (hostInput.value === entered) hostInput.value = ""; })
            .catch((error) => setStatus(`保存失败：${error.message}`));
    });

    settingsStore.load()
        .then((storedSettings) => {
            settings = policy.normalizeSettings(storedSettings);
            render();
        })
        .catch((error) => setStatus(`无法读取设置：${error.message}`));

    extensionAPI.storage.onChanged.addListener((changes, areaName) => {
        if (areaName !== "local") return;
        if (!Object.keys(policy.DEFAULT_SETTINGS).some((key) => key in changes)) return;
        settings = policy.normalizeSettings({
            globalMode: "globalMode" in changes ? changes.globalMode.newValue : settings.globalMode,
            disabledSites: "disabledSites" in changes ? changes.disabledSites.newValue : settings.disabledSites,
            autoDisabledSites: "autoDisabledSites" in changes ? changes.autoDisabledSites.newValue : settings.autoDisabledSites,
            enabledSites: "enabledSites" in changes ? changes.enabledSites.newValue : settings.enabledSites,
        });
        render();
    });
}());
