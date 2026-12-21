import {
  RECENT_KEY,
  STORAGE_KEY,
  clearRecent,
  loadRecent,
  loadSettings,
  normalizeSettings,
  saveSettings
} from "../shared/defaults.js";
import {
  buildRelativeDestination,
  detectFileType,
  extractHostFromUrl,
  findMatchingRule
} from "../shared/path-engine.js";
import {
  describeStatus,
  enableTransitionsAfterFirstPaint,
  hydrateIcons,
  icon,
  renderCrumbs
} from "../shared/ui-helpers.js";

const DEFAULT_CUSTOM_TEMPLATE = "{site}/{type}/{year}";
const MODE_BADGE = {
  default: { text: "Default", tone: "ok" },
  off: { text: "Not allowlisted", tone: "warn" },
  allow: { text: "Allowed", tone: "accent" },
  custom: { text: "Custom", tone: "violet" },
  ignore: { text: "Ignored", tone: "danger" }
};

let state = null;
let recentItems = [];
let activeUrl = "";
let activeHost = "";
let tplSaveTimer = null;

const el = id => document.getElementById(id);

function sitePattern(host) {
  return (host || "").replace(/^www\./i, "").toLowerCase();
}

function isExactRule(rule) {
  return Boolean(rule) && sitePattern(rule.pattern.trim()) === sitePattern(activeHost);
}

function nextRuleId(rules) {
  return rules.reduce((acc, r) => Math.max(acc, Number(r.id) || 0), 0) + 1;
}

/** Which segmented button reflects the current tab's rule. */
function currentMode(settings) {
  const rule = findMatchingRule(activeHost, settings.rules);
  if (!rule) return "default";
  // Outside allowlist mode an Allow rule behaves exactly like Default.
  if (rule.action === "allow" && !settings.allowlistOnly) return "default";
  return rule.action;
}

/**
 * Apply a popup choice for the current site to `settings.rules`.
 * Only ever edits a rule written for exactly this site; broader rules (e.g. *.reddit.com)
 * are shadowed by a new site-specific rule instead of being rewritten or deleted.
 */
function applyMode(settings, mode, template) {
  const pattern = sitePattern(activeHost);
  const matched = findMatchingRule(activeHost, settings.rules);
  const exact = isExactRule(matched) ? matched : null;

  if (mode === "default") {
    if (exact) settings.rules = settings.rules.filter(r => r.id !== exact.id);
    const broader = findMatchingRule(activeHost, settings.rules);
    // In allowlist mode "Off" means not sorted, which an Ignore rule expresses; otherwise Allow == default.
    const neutral = settings.allowlistOnly ? "ignore" : "allow";
    if (broader && broader.action !== neutral) {
      settings.rules.unshift({ id: nextRuleId(settings.rules), enabled: true, pattern, action: neutral, template: "" });
    }
    return;
  }

  let tpl = "";
  if (mode === "custom") {
    // A typed template is kept as-is (blank falls back to the default template in the engine).
    tpl = typeof template === "string"
      ? template
      : (exact?.action === "custom" && exact.template) ||
        (matched?.action === "custom" && matched.template) ||
        DEFAULT_CUSTOM_TEMPLATE;
  }

  if (exact) {
    exact.action = mode;
    exact.enabled = true;
    exact.template = tpl;
  } else {
    settings.rules.unshift({ id: nextRuleId(settings.rules), enabled: true, pattern, action: mode, template: tpl });
  }
}

/** Read-modify-write against storage so a popup edit never overwrites changes made in the options page. */
async function updateSettings(mutate) {
  const fresh = await loadSettings();
  mutate(fresh);
  state = await saveSettings(fresh);
  return state;
}

/* ---------------- Rendering ---------------- */

function renderHeader() {
  const status = describeStatus(state);
  el("masterToggle").checked = state.enabled;
  el("statusLabel").textContent = state.enabled ? status.detail : `${status.title} · ${status.detail}`;
  el("popupHead").classList.toggle("paused", !state.enabled);

  document.querySelectorAll("#pauseRow .seg-btn").forEach(btn => {
    btn.classList.toggle("active", !state.enabled && state.pauseLabel === btn.dataset.pause);
  });
}

function renderActiveTab() {
  const hasSite = Boolean(activeHost);
  el("activeDomain").textContent = hasSite ? sitePattern(activeHost) : "Not a web page";

  const mode = hasSite ? currentMode(state) : null;
  document.querySelectorAll("#overrideMode .seg-btn").forEach(btn => {
    btn.disabled = !hasSite;
    if (btn.dataset.mode === "allow") btn.classList.toggle("hidden", !state.allowlistOnly);
    if (btn.dataset.mode === "default") btn.textContent = state.allowlistOnly ? "Off" : "Default";
    btn.classList.toggle("active", btn.dataset.mode === mode);
  });

  const pill = el("rulePill");
  const tplInput = el("customTplInput");

  if (!hasSite) {
    pill.className = "badge plain";
    pill.textContent = "—";
    tplInput.classList.add("hidden");
    el("miniPath").textContent = "";
    el("miniNote").textContent = "Open a website to see where its downloads go.";
    el("miniNote").className = "dest-note";
    return;
  }

  const badgeKey = mode === "default" && state.allowlistOnly ? "off" : mode;
  pill.className = `badge ${MODE_BADGE[badgeKey].tone}`;
  pill.textContent = MODE_BADGE[badgeKey].text;

  if (mode === "custom") {
    tplInput.classList.remove("hidden");
    if (document.activeElement !== tplInput) {
      tplInput.value = findMatchingRule(activeHost, state.rules)?.template || "";
    }
  } else {
    tplInput.classList.add("hidden");
  }

  const dest = buildRelativeDestination({
    url: activeUrl,
    host: activeHost,
    filename: "example.pdf",
    settings: state,
    date: new Date()
  });
  renderCrumbs(el("miniPath"), dest.segments, { skipped: dest.skip });
  el("miniNote").textContent = dest.skip ? dest.reason : "";
  el("miniNote").className = "dest-note" + (dest.skip ? " warn" : "");
}

function relativeTime(ts) {
  if (!ts) return "";
  const mins = Math.round((Date.now() - ts) / 60000);
  if (mins < 1) return "now";
  if (mins < 60) return `${mins}m`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.round(hours / 24);
  return days === 1 ? "1 day" : `${days} days`;
}

function renderRecent() {
  const list = el("recentList");
  list.textContent = "";
  el("clearRecentBtn").classList.toggle("hidden", recentItems.length === 0);

  if (recentItems.length === 0) {
    const empty = document.createElement("div");
    empty.className = "recent-empty";
    empty.append(icon("folder", 22), document.createTextNode("Sorted downloads will show up here."));
    list.appendChild(empty);
    return;
  }

  recentItems.slice(0, 6).forEach(item => {
    const row = document.createElement("div");
    row.className = "recent-item";

    const name = item.filename || "download";
    const type = detectFileType(name, state.types);
    const tile = document.createElement("span");
    tile.className = "file-tile";
    tile.dataset.cat = type.category;
    tile.textContent = type.ext === "noext" ? "—" : type.ext.slice(0, 4);

    const info = document.createElement("div");
    info.className = "recent-info";
    const file = document.createElement("span");
    file.className = "recent-file";
    file.textContent = name;
    file.title = name;
    const dest = document.createElement("span");
    dest.className = "recent-dest";
    dest.textContent = `${item.folder}/`;
    dest.title = `Downloads/${item.folder}/`;
    info.append(file, dest);

    const time = document.createElement("span");
    time.className = "recent-time";
    time.textContent = relativeTime(item.timestamp);

    const openBtn = document.createElement("button");
    openBtn.type = "button";
    openBtn.className = "icon-btn folder-btn";
    openBtn.title = "Show in folder";
    openBtn.setAttribute("aria-label", `Show ${name} in folder`);
    openBtn.appendChild(icon("folder", 15));
    openBtn.addEventListener("click", async () => {
      try {
        if (typeof item.id === "number") await browser.downloads.show(item.id);
      } catch {
        openBtn.disabled = true;
        openBtn.title = "File was moved or deleted";
      }
    });

    row.append(tile, info, time, openBtn);
    list.appendChild(row);
  });
}

function renderAll() {
  renderHeader();
  renderActiveTab();
  renderRecent();
}

/* ---------------- Events ---------------- */

async function sendRuntime(msg) {
  const res = await browser.runtime.sendMessage(msg);
  if (res?.settings) state = normalizeSettings(res.settings);
  renderAll();
}

function openOptions() {
  browser.runtime.openOptionsPage();
  window.close();
}

function bindEvents() {
  el("openOptionsBtn").addEventListener("click", openOptions);

  el("masterToggle").addEventListener("change", e => {
    sendRuntime(e.target.checked
      ? { type: "sitesort:resume" }
      : { type: "sitesort:pause", label: "manual", durationMs: 0 });
  });

  document.querySelectorAll("#pauseRow .seg-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      const label = btn.dataset.pause;
      const alreadyActive = !state.enabled && state.pauseLabel === label;
      sendRuntime(alreadyActive
        ? { type: "sitesort:resume" }
        : { type: "sitesort:pause", label, durationMs: Number(btn.dataset.ms) || 0 });
    });
  });

  document.querySelectorAll("#overrideMode .seg-btn").forEach(btn => {
    btn.addEventListener("click", async () => {
      if (!activeHost) return;
      clearTimeout(tplSaveTimer);
      tplSaveTimer = null;
      await updateSettings(s => applyMode(s, btn.dataset.mode));
      renderActiveTab();
      if (btn.dataset.mode === "custom") el("customTplInput").focus();
    });
  });

  el("customTplInput").addEventListener("input", e => {
    if (!activeHost) return;
    const template = e.target.value;
    // Preview immediately against local state, persist shortly after typing stops.
    applyMode(state, "custom", template);
    renderActiveTab();
    clearTimeout(tplSaveTimer);
    tplSaveTimer = setTimeout(() => {
      tplSaveTimer = null;
      updateSettings(s => applyMode(s, "custom", template)).catch(() => {});
    }, 300);
  });

  el("clearRecentBtn").addEventListener("click", async () => {
    await clearRecent();
    recentItems = [];
    renderRecent();
  });

  browser.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes[RECENT_KEY]) {
      recentItems = Array.isArray(changes[RECENT_KEY].newValue) ? changes[RECENT_KEY].newValue : [];
      renderRecent();
    }
    if (changes[STORAGE_KEY]?.newValue && !tplSaveTimer) {
      state = normalizeSettings(changes[STORAGE_KEY].newValue);
      renderHeader();
      renderActiveTab();
    }
  });
}

function showFavicon(url) {
  const img = el("siteFavicon");
  if (!url || !/^(https?:|data:image\/)/i.test(url)) return;
  img.addEventListener("load", () => {
    img.classList.remove("hidden");
    el("siteFaviconFallback").classList.add("hidden");
  }, { once: true });
  img.src = url;
}

async function init() {
  hydrateIcons();
  const [loadedState, loadedRecent, tabs] = await Promise.all([
    loadSettings(),
    loadRecent(),
    browser.tabs.query({ active: true, currentWindow: true }).catch(() => [])
  ]);

  state = loadedState;
  recentItems = loadedRecent;
  activeUrl = tabs?.[0]?.url || "";
  activeHost = extractHostFromUrl(activeUrl);
  if (activeHost) showFavicon(tabs[0].favIconUrl);

  bindEvents();
  renderAll();
  enableTransitionsAfterFirstPaint();

  if (!state.enabled && state.pauseUntil > 0 && Date.now() >= state.pauseUntil) {
    sendRuntime({ type: "sitesort:resume" });
  }
}

init();
