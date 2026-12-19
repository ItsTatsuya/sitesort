import {
  clearRecent,
  loadRecent,
  loadSettings,
  saveSettings
} from "../shared/defaults.js";
import {
  buildRelativeDestination,
  extractHostFromUrl,
  findMatchingRule
} from "../shared/path-engine.js";

let state = null;
let recentItems = [];
let activeUrl = "";
let activeHost = "";

const el = id => document.getElementById(id);

function nextRuleId() {
  const max = state.rules.reduce((acc, r) => Math.max(acc, Number(r.id) || 0), 0);
  return max + 1;
}

function getDisplayStatus() {
  if (state.enabled) return "Sorting every download";
  if (state.pauseLabel === "restart") return "Paused until restart";
  if (state.pauseUntil > Date.now()) {
    const mins = Math.max(1, Math.ceil((state.pauseUntil - Date.now()) / 60000));
    return `Paused · ${mins}m left`;
  }
  return "Paused";
}

function getCleanSitePattern(host) {
  return (host || "").replace(/^www\./i, "");
}

function renderHeader() {
  el("masterToggle").checked = state.enabled;
  el("statusLabel").textContent = getDisplayStatus();

  document.querySelectorAll("#pauseRow .pause-btn").forEach(btn => {
    const active = !state.enabled && state.pauseLabel === btn.dataset.pause;
    btn.classList.toggle("active", active);
  });
}

function renderActiveTab() {
  const hasSite = Boolean(activeHost);
  el("activeDomain").textContent = hasSite ? getCleanSitePattern(activeHost) : "Not a web page";

  document.querySelectorAll("#overrideMode .radio-pill").forEach(btn => {
    btn.disabled = !hasSite;
  });

  const rule = hasSite ? findMatchingRule(activeHost, state.rules) : null;
  const mode = !rule ? "default" : (rule.action === "ignore" ? "ignore" : "custom");

  document.querySelectorAll("#overrideMode .radio-pill").forEach(btn => {
    btn.classList.toggle("active", hasSite && btn.dataset.mode === mode);
  });

  const tplInput = el("customTplInput");
  if (hasSite && mode === "custom") {
    tplInput.classList.remove("hidden");
    if (document.activeElement !== tplInput) {
      tplInput.value = rule.template;
    }
  } else {
    tplInput.classList.add("hidden");
  }

  const pill = el("rulePill");
  if (!hasSite) {
    pill.textContent = "—";
    pill.className = "rule-text";
    el("miniPath").textContent = "Open any website to preview its destination.";
    return;
  }

  if (mode === "ignore") {
    pill.textContent = "Ignored";
    pill.className = "rule-text ignore";
  } else if (mode === "custom") {
    pill.textContent = "Custom";
    pill.className = "rule-text custom";
  } else {
    pill.textContent = "Default";
    pill.className = "rule-text";
  }

  const dest = buildRelativeDestination({
    url: activeUrl,
    host: activeHost,
    filename: "file.pdf",
    settings: state,
    date: new Date()
  });

  el("miniPath").textContent = dest.skip
    ? `→ Downloads/file.pdf (${dest.reason})`
    : `→ Downloads/${dest.relativePath}`;
}

function renderRecent() {
  const list = el("recentList");
  list.textContent = "";

  const clearBtn = el("clearRecentBtn");
  clearBtn.classList.toggle("hidden", recentItems.length === 0);

  if (recentItems.length === 0) {
    const empty = document.createElement("div");
    empty.className = "recent-empty";
    empty.textContent = "No sorted downloads yet.";
    list.appendChild(empty);
    return;
  }

  recentItems.slice(0, 5).forEach(item => {
    const row = document.createElement("div");
    row.className = "recent-item";

    const info = document.createElement("div");
    info.className = "recent-info";
    const file = document.createElement("span");
    file.className = "recent-file";
    file.textContent = item.filename || "download";
    const dest = document.createElement("span");
    dest.className = "recent-dest";
    dest.textContent = `${item.folder}/`;
    info.append(file, dest);

    const openBtn = document.createElement("button");
    openBtn.type = "button";
    openBtn.className = "icon-btn folder-btn";
    openBtn.title = "Show in folder";
    openBtn.setAttribute("aria-label", `Show ${item.filename} in folder`);
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("width", "13");
    svg.setAttribute("height", "13");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "1.8");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", "M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z");
    svg.appendChild(path);
    openBtn.appendChild(svg);

    openBtn.addEventListener("click", async () => {
      try {
        if (typeof item.id === "number") {
          await browser.downloads.show(item.id);
        }
      } catch {
        // File may have been moved/deleted.
      }
    });

    row.append(info, openBtn);
    list.appendChild(row);
  });
}

function renderAll() {
  renderHeader();
  renderActiveTab();
  renderRecent();
}

function openOptions() {
  browser.runtime.openOptionsPage();
  window.close();
}

function bindEvents() {
  el("gearBtn").addEventListener("click", openOptions);
  el("openOptionsBtn").addEventListener("click", openOptions);

  el("masterToggle").addEventListener("change", async e => {
    const msg = e.target.checked
      ? { type: "sitesort:resume" }
      : { type: "sitesort:pause", label: "manual", durationMs: 0 };
    const res = await browser.runtime.sendMessage(msg);
    if (res?.settings) state = res.settings;
    renderAll();
  });

  document.querySelectorAll("#pauseRow .pause-btn").forEach(btn => {
    btn.addEventListener("click", async () => {
      const label = btn.dataset.pause;
      const durationMs = Number(btn.dataset.ms) || 0;
      const alreadyActive = !state.enabled && state.pauseLabel === label;
      const msg = alreadyActive
        ? { type: "sitesort:resume" }
        : { type: "sitesort:pause", label, durationMs };
      const res = await browser.runtime.sendMessage(msg);
      if (res?.settings) state = res.settings;
      renderAll();
    });
  });

  document.querySelectorAll("#overrideMode .radio-pill").forEach(btn => {
    btn.addEventListener("click", async () => {
      if (!activeHost) return;
      const mode = btn.dataset.mode;
      const existing = findMatchingRule(activeHost, state.rules);
      const pattern = getCleanSitePattern(activeHost);

      if (mode === "default") {
        if (existing) {
          state.rules = state.rules.filter(r => r.id !== existing.id);
        }
      } else if (mode === "ignore") {
        if (existing) {
          existing.action = "ignore";
          existing.enabled = true;
          existing.template = "";
        } else {
          state.rules.unshift({ id: nextRuleId(), enabled: true, pattern, action: "ignore", template: "" });
        }
      } else {
        if (existing) {
          existing.action = "custom";
          existing.enabled = true;
          if (!existing.template) existing.template = "{site}/{type}/{year}";
        } else {
          state.rules.unshift({ id: nextRuleId(), enabled: true, pattern, action: "custom", template: "{site}/{type}/{year}" });
        }
      }

      state = await saveSettings(state);
      renderActiveTab();
    });
  });

  let saveTimer = null;
  el("customTplInput").addEventListener("input", e => {
    if (!activeHost) return;
    const existing = findMatchingRule(activeHost, state.rules);
    if (!existing || existing.action !== "custom") return;
    existing.template = e.target.value;
    renderActiveTab();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      state = await saveSettings(state);
    }, 250);
  });

  el("clearRecentBtn").addEventListener("click", async () => {
    await clearRecent();
    recentItems = [];
    renderRecent();
  });
}

async function init() {
  const [loadedState, loadedRecent, tabs] = await Promise.all([
    loadSettings(),
    loadRecent(),
    browser.tabs.query({ active: true, currentWindow: true }).catch(() => [])
  ]);

  state = loadedState;
  recentItems = loadedRecent;
  activeUrl = tabs?.[0]?.url || "";
  activeHost = extractHostFromUrl(activeUrl);

  if (!state.enabled && state.pauseUntil > 0 && Date.now() >= state.pauseUntil) {
    const res = await browser.runtime.sendMessage({ type: "sitesort:resume" });
    if (res?.settings) state = res.settings;
  }

  bindEvents();
  renderAll();
}

init();
