import {
  PRESETS,
  PREVIEW_SAMPLES,
  RULE_ACTIONS,
  STORAGE_KEY,
  TOKENS,
  loadSettings,
  normalizeSettings,
  resetSettings,
  saveSettings
} from "../shared/defaults.js";
import {
  buildRelativeDestination,
  detectFileType,
  syncTemplateWithDateAndType
} from "../shared/path-engine.js";
import {
  badgeTone,
  describeStatus,
  enableTransitionsAfterFirstPaint,
  hydrateIcons,
  icon,
  renderCrumbs
} from "../shared/ui-helpers.js";

const SAVE_DELAY_MS = 400;
const RUNTIME_FIELDS = ["enabled", "pauseUntil", "pauseLabel"];

const TABS = {
  options: { title: "General", sub: "How downloads are organised into folders." },
  rules: { title: "Site rules", sub: "Per-site overrides, ignores and the allowlist." },
  types: { title: "File types", sub: "Categories used by the {type} token." }
};

const ACTION_META = {
  allow: { label: "Allow", tone: "accent", hint: "Sorted with your default template." },
  custom: { label: "Custom", tone: "violet", hint: "Sorted with the template below." },
  ignore: { label: "Ignore", tone: "danger", hint: "Left in the Downloads root, never sorted." }
};

let state = null;
let lastSavedJson = "";
let saveTimer = null;
let selectedSampleId = PREVIEW_SAMPLES[0].id;
let newRuleAction = "allow";
let toastTimer = null;
let saveStateTimer = null;

const el = id => document.getElementById(id);

/* ---------------- Saving ---------------- */

function setSaveState(kind, text) {
  const node = el("saveState");
  node.classList.remove("saving", "saved-now", "error");
  if (kind) node.classList.add(kind);
  el("saveStateText").textContent = text;
  clearTimeout(saveStateTimer);
  if (kind === "saved-now") {
    saveStateTimer = setTimeout(() => setSaveState("", "All changes saved"), 1600);
  }
}

async function flushSave() {
  clearTimeout(saveTimer);
  saveTimer = null;
  try {
    // Pause/resume is owned by the background script; never write back a stale copy of it.
    const stored = await loadSettings();
    for (const key of RUNTIME_FIELDS) state[key] = stored[key];
    state = await saveSettings(state);
    lastSavedJson = JSON.stringify(state);
    setSaveState("saved-now", "Saved");
  } catch (err) {
    console.error("[SiteSort] save failed:", err);
    setSaveState("error", "Couldn't save");
  }
  renderGlobalStatus();
}

/** Debounced autosave for typing; structural changes call flushSave() directly. */
function scheduleSave() {
  setSaveState("saving", "Saving…");
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flushSave, SAVE_DELAY_MS);
}

function showToast(msg, isError = false) {
  const toast = el("toast");
  toast.textContent = msg;
  toast.classList.toggle("error", isError);
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), 2200);
}

/* ---------------- Rendering ---------------- */

// `state` is replaced after every save and every external change, so event handlers must look
// rules/types up again when they fire instead of holding on to the object they were rendered from.
const liveRule = id => state.rules.find(r => r.id === id);
const liveType = key => state.types.find(t => t.key === key);

function nextRuleId() {
  return state.rules.reduce((acc, r) => Math.max(acc, Number(r.id) || 0), 0) + 1;
}

function switchTab(tabName) {
  const meta = TABS[tabName] || TABS.options;
  el("pageTitle").textContent = meta.title;
  el("pageSub").textContent = meta.sub;
  document.querySelectorAll(".nav-item").forEach(btn => {
    const active = btn.dataset.tab === tabName;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-selected", active ? "true" : "false");
  });
  document.querySelectorAll(".view-pane").forEach(pane => {
    pane.classList.toggle("hidden", pane.id !== `tab-${tabName}`);
  });
  el("previewCard").classList.toggle("hidden", tabName === "types");
}

function renderGlobalStatus() {
  const status = describeStatus(state);
  el("statusCard").classList.toggle("paused", !state.enabled);
  el("globalToggle").checked = state.enabled;
  el("globalStatusText").textContent = status.title;
  el("globalStatusSub").textContent = status.detail;
}

/** Set a form control's value without fighting the user while they type in it. */
function setControl(id, prop, value) {
  const node = el(id);
  if (document.activeElement === node && prop === "value") return;
  if (node[prop] !== value) node[prop] = value;
}

function renderFormValues() {
  setControl("templateInput", "value", state.template);
  setControl("baseFolderInput", "value", state.baseFolder);
  setControl("optStripWww", "checked", state.stripWww);
  setControl("optKeepSub", "checked", state.keepSub);
  setControl("optLowercase", "checked", state.lowercase);
  setControl("optDotStyle", "value", state.dotStyle);
  setControl("optFallback", "value", state.fallback);
  setControl("optDateLayout", "value", state.dateLayout);
  setControl("optMonthFmt", "value", state.monthFmt);
  setControl("optUseType", "checked", state.useType);
  setControl("optZeroPad", "checked", state.zeroPad);
  setControl("optNotify", "checked", state.notify);
  setControl("optPrivate", "checked", state.privateWin);
  setControl("optAllowlistOnly", "checked", state.allowlistOnly);
  setControl("optMinKb", "value", String(state.minKb));

  document.querySelectorAll("#conflictGroup .seg-btn").forEach(btn => {
    const active = btn.dataset.conflict === state.conflict;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-checked", active ? "true" : "false");
  });
}

function renderPresets() {
  const container = el("presetGroup");
  container.textContent = "";
  const current = state.template.trim();
  PRESETS.forEach(p => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "preset-btn" + (current === p.tpl ? " active" : "");
    btn.textContent = p.label;
    btn.title = p.tpl;
    btn.addEventListener("click", () => {
      state.template = p.tpl;
      state.dateLayout = p.dateLayout;
      state.useType = p.useType;
      renderFormValues();
      renderPresets();
      renderPreview();
      scheduleSave();
    });
    container.appendChild(btn);
  });
}

function renderTokens() {
  const row = el("tokenRow");
  TOKENS.forEach(({ token, desc }) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "token-btn";
    btn.textContent = token;
    btn.title = desc;
    btn.addEventListener("click", () => {
      const inp = el("templateInput");
      const cur = inp.value.trim().replace(/\/+$/, "");
      state.template = cur ? `${cur}/${token}` : token;
      state.useType = state.template.includes("{type}");
      inp.value = state.template;
      el("optUseType").checked = state.useType;
      renderPresets();
      renderPreview();
      scheduleSave();
    });
    row.appendChild(btn);
  });
}

function previewFor(sample, now) {
  return buildRelativeDestination({
    url: sample.url,
    referrer: sample.referrer,
    host: sample.host,
    filename: sample.file,
    sizeBytes: sample.sizeKb * 1024,
    settings: state,
    date: now
  });
}

function renderPreview() {
  const sample = PREVIEW_SAMPLES.find(s => s.id === selectedSampleId) || PREVIEW_SAMPLES[0];
  const now = new Date();
  const res = previewFor(sample, now);

  renderCrumbs(el("pathBar"), res.segments, { skipped: res.skip });
  el("previewSource").textContent = sample.referrer || sample.url;

  const badge = el("previewBadge");
  badge.className = `badge ${badgeTone(res)}`;
  badge.textContent = res.reason;
  const linksToRules = Boolean(res.rule) || res.reason === "Not on allowlist";
  badge.classList.toggle("clickable", linksToRules);
  badge.disabled = !linksToRules;
  badge.title = linksToRules ? "Open site rules" : "";

  const strip = el("treeStrip");
  strip.textContent = "";
  PREVIEW_SAMPLES.filter(s => s.id !== sample.id).slice(0, 4).forEach(s => {
    const r = previewFor(s, now);
    const row = document.createElement("div");
    row.className = "tree-row";
    const fileSpan = document.createElement("span");
    fileSpan.className = "tree-file";
    fileSpan.textContent = s.file;
    const destSpan = document.createElement("span");
    destSpan.className = "tree-dest" + (r.skip ? " skip" : "");
    destSpan.textContent = r.skip ? `→ Downloads/  · ${r.reason}` : `→ ${r.folder}/`;
    row.append(fileSpan, destSpan);
    strip.appendChild(row);
  });
}

function renderRules() {
  const list = el("rulesBody");
  list.textContent = "";
  el("rulesCount").textContent = String(state.rules.length);

  if (state.rules.length === 0) {
    const li = document.createElement("li");
    li.className = "rule-empty";
    li.textContent = state.allowlistOnly
      ? "No rules yet. Allowlist mode is on, so nothing is sorted until you add an Allow rule."
      : "No rules yet. Every download uses your default template.";
    list.appendChild(li);
    return;
  }

  state.rules.forEach(rule => {
    const meta = ACTION_META[rule.action] || ACTION_META.custom;
    const li = document.createElement("li");
    li.className = "rule-item" + (rule.enabled === false ? " disabled" : "");

    const sw = document.createElement("label");
    sw.className = "switch sm";
    sw.title = rule.enabled === false ? "Enable rule" : "Disable rule";
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.checked = rule.enabled !== false;
    cb.setAttribute("aria-label", `Enable rule for ${rule.pattern}`);
    cb.addEventListener("change", () => {
      const current = liveRule(rule.id);
      if (!current) return;
      current.enabled = cb.checked;
      li.classList.toggle("disabled", !cb.checked);
      renderPreview();
      flushSave();
    });
    const slider = document.createElement("span");
    slider.className = "slider";
    sw.append(cb, slider);

    const main = document.createElement("div");
    main.className = "rule-main";
    const pat = document.createElement("span");
    pat.className = "rule-pattern";
    pat.textContent = rule.pattern;
    pat.title = rule.pattern;
    const tpl = document.createElement("span");
    tpl.className = "rule-template";
    tpl.textContent = rule.action === "ignore"
      ? "Stays in Downloads root"
      : (rule.action === "allow" ? "Default template" : rule.template || "Default template");
    main.append(pat, tpl);

    const badge = document.createElement("span");
    badge.className = `badge ${meta.tone}`;
    badge.textContent = meta.label;

    const del = document.createElement("button");
    del.type = "button";
    del.className = "icon-btn danger";
    del.title = "Remove rule";
    del.setAttribute("aria-label", `Remove rule for ${rule.pattern}`);
    del.appendChild(icon("trash", 15));
    del.addEventListener("click", () => {
      state.rules = state.rules.filter(r => r.id !== rule.id);
      renderRules();
      renderPreview();
      flushSave();
      showToast(`Removed ${rule.pattern}`);
    });

    li.append(sw, main, badge, del);
    list.appendChild(li);
  });
}

function renderNewRuleAction() {
  document.querySelectorAll("#newRuleAction .seg-btn").forEach(btn => {
    const active = btn.dataset.action === newRuleAction;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-checked", active ? "true" : "false");
  });
  el("newRuleTemplateField").classList.toggle("hidden", newRuleAction !== "custom");
  el("newRuleHint").textContent = ACTION_META[newRuleAction].hint;
}

/** Cheap update for the filename tester: only touches classes and text. */
function renderTypeMatch() {
  const testName = el("testExtInput").value.trim();
  const match = detectFileType(testName, state.types);
  const result = el("testExtResult");
  result.textContent = testName ? `${match.category}` : "Type a filename";
  result.className = `badge ${testName && match.category !== "Other" ? "accent" : "plain"}`;

  document.querySelectorAll("#typeGrid .type-card").forEach(card => {
    card.classList.toggle("matched", Boolean(testName) && card.dataset.key === match.category);
    card.querySelectorAll(".ext-chip").forEach(chip => {
      chip.classList.toggle("hit", card.dataset.key === match.category && chip.dataset.ext === match.ext);
    });
  });
}

function renderTypes() {
  const grid = el("typeGrid");
  grid.textContent = "";

  state.types.forEach(typeObj => {
    const card = document.createElement("div");
    card.className = "card type-card" + (typeObj.enabled === false ? " off" : "");
    card.dataset.key = typeObj.key;

    const head = document.createElement("div");
    head.className = "type-head";
    const name = document.createElement("span");
    name.className = "type-name";
    name.textContent = typeObj.key;
    const count = document.createElement("span");
    count.className = "type-count";
    count.textContent = `${typeObj.exts.length}`;
    name.appendChild(count);

    const sw = document.createElement("label");
    sw.className = "switch sm";
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.checked = typeObj.enabled !== false;
    cb.setAttribute("aria-label", `Use ${typeObj.key} category`);
    cb.addEventListener("change", () => {
      const current = liveType(typeObj.key);
      if (!current) return;
      current.enabled = cb.checked;
      card.classList.toggle("off", !cb.checked);
      renderTypeMatch();
      renderPreview();
      flushSave();
    });
    const slider = document.createElement("span");
    slider.className = "slider";
    sw.append(cb, slider);
    head.append(name, sw);

    const extList = document.createElement("div");
    extList.className = "ext-list";
    typeObj.exts.forEach(ext => {
      const chip = document.createElement("span");
      chip.className = "ext-chip";
      chip.dataset.ext = ext;
      chip.append(document.createTextNode(`.${ext}`));
      const rm = document.createElement("button");
      rm.type = "button";
      rm.setAttribute("aria-label", `Remove .${ext}`);
      rm.appendChild(icon("x", 11));
      rm.addEventListener("click", () => {
        const current = liveType(typeObj.key);
        if (!current) return;
        current.exts = current.exts.filter(x => x !== ext);
        renderTypes();
        renderPreview();
        flushSave();
      });
      chip.appendChild(rm);
      extList.appendChild(chip);
    });

    const addRow = document.createElement("form");
    addRow.className = "ext-add";
    const inp = document.createElement("input");
    inp.type = "text";
    inp.className = "input mono";
    inp.placeholder = "Add extension";
    inp.spellcheck = false;
    inp.setAttribute("aria-label", `Add extension to ${typeObj.key}`);
    const addBtn = document.createElement("button");
    addBtn.type = "submit";
    addBtn.className = "btn sm";
    addBtn.textContent = "Add";
    addRow.addEventListener("submit", e => {
      e.preventDefault();
      const clean = inp.value.trim().toLowerCase().replace(/^\.+/, "");
      if (!clean || /[\s/\\]/.test(clean)) return;
      // An extension belongs to one category: move it rather than leave a duplicate that never matches.
      const current = liveType(typeObj.key);
      if (!current) return;
      const owner = state.types.find(t => t.exts.includes(clean));
      if (owner === current) { inp.value = ""; return; }
      if (owner) owner.exts = owner.exts.filter(x => x !== clean);
      current.exts.push(clean);
      renderTypes();
      renderPreview();
      flushSave();
      if (owner) showToast(`.${clean} moved from ${owner.key}`);
      grid.querySelector(`.type-card[data-key="${CSS.escape(typeObj.key)}"] .ext-add input`)?.focus();
    });
    addRow.append(inp, addBtn);

    card.append(head, extList, addRow);
    grid.appendChild(card);
  });

  renderTypeMatch();
}

function renderAll() {
  renderGlobalStatus();
  renderFormValues();
  renderPresets();
  renderPreview();
  renderRules();
  renderTypes();
}

/* ---------------- Events ---------------- */

function bindSetting(id, key, { prop = "checked", event = "change", parse = v => v, immediate = true } = {}) {
  el(id).addEventListener(event, e => {
    state[key] = parse(e.target[prop]);
    renderPreview();
    if (immediate) flushSave(); else scheduleSave();
  });
}

function bindEvents() {
  document.querySelectorAll(".nav-item").forEach(btn => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });

  el("globalToggle").addEventListener("change", async e => {
    const msg = e.target.checked
      ? { type: "sitesort:resume" }
      : { type: "sitesort:pause", label: "manual", durationMs: 0 };
    const res = await browser.runtime.sendMessage(msg);
    if (res?.settings) {
      for (const key of RUNTIME_FIELDS) state[key] = res.settings[key];
    }
    renderGlobalStatus();
    renderPreview();
  });

  el("sampleSelect").addEventListener("change", e => {
    selectedSampleId = e.target.value;
    renderPreview();
  });

  el("previewBadge").addEventListener("click", () => switchTab("rules"));

  el("templateInput").addEventListener("input", e => {
    state.template = e.target.value;
    state.useType = state.template.includes("{type}");
    el("optUseType").checked = state.useType;
    renderPresets();
    renderPreview();
    scheduleSave();
  });

  bindSetting("baseFolderInput", "baseFolder", { prop: "value", event: "input", immediate: false });
  bindSetting("optFallback", "fallback", { prop: "value", event: "input", immediate: false });
  bindSetting("optMinKb", "minKb", {
    prop: "value",
    event: "input",
    immediate: false,
    parse: v => Math.max(0, Math.floor(Number(v)) || 0)
  });
  bindSetting("optStripWww", "stripWww");
  bindSetting("optKeepSub", "keepSub");
  bindSetting("optLowercase", "lowercase");
  bindSetting("optDotStyle", "dotStyle", { prop: "value" });
  bindSetting("optMonthFmt", "monthFmt", { prop: "value" });
  bindSetting("optZeroPad", "zeroPad");
  bindSetting("optNotify", "notify");
  bindSetting("optPrivate", "privateWin");

  el("optAllowlistOnly").addEventListener("change", e => {
    state.allowlistOnly = e.target.checked;
    renderRules();
    renderPreview();
    flushSave();
    showToast(state.allowlistOnly ? "Allowlist mode on" : "Allowlist mode off");
  });

  const syncTemplate = () => {
    state.template = syncTemplateWithDateAndType(state.template, state.dateLayout, state.useType);
    el("templateInput").value = state.template;
    renderPresets();
    renderPreview();
    flushSave();
  };

  el("optDateLayout").addEventListener("change", e => {
    state.dateLayout = e.target.value;
    syncTemplate();
  });

  el("optUseType").addEventListener("change", e => {
    state.useType = e.target.checked;
    syncTemplate();
  });

  document.querySelectorAll("#conflictGroup .seg-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      state.conflict = btn.dataset.conflict;
      renderFormValues();
      flushSave();
    });
  });

  document.querySelectorAll("#newRuleAction .seg-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      newRuleAction = btn.dataset.action;
      renderNewRuleAction();
    });
  });

  el("addRuleForm").addEventListener("submit", e => {
    e.preventDefault();
    const pattern = el("newRulePattern").value.trim();
    if (!pattern) {
      showToast("Enter a site first", true);
      el("newRulePattern").focus();
      return;
    }
    const action = RULE_ACTIONS.includes(newRuleAction) ? newRuleAction : "custom";
    const template = action === "custom"
      ? (el("newRuleTemplate").value.trim() || "{site}/{year}/{month}")
      : "";

    state.rules.unshift({ id: nextRuleId(), enabled: true, pattern, action, template });
    el("newRulePattern").value = "";
    renderRules();
    renderPreview();
    flushSave();
    showToast(`${ACTION_META[action].label} rule added for ${pattern}`);
  });

  el("testExtInput").addEventListener("input", renderTypeMatch);

  el("resetBtn").addEventListener("click", async () => {
    if (!window.confirm("Reset all SiteSort settings, rules and file types to their defaults?")) return;
    clearTimeout(saveTimer);
    state = await resetSettings();
    lastSavedJson = JSON.stringify(state);
    renderAll();
    showToast("Defaults restored");
  });

  el("exportBtn").addEventListener("click", () => {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "sitesort-settings.json";
    document.body.appendChild(a);
    a.click();
    a.remove();
    // Revoking synchronously can abort the download before Firefox has read the blob.
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    showToast("Settings exported");
  });

  el("importBtn").addEventListener("click", () => el("importFileInput").click());
  el("importFileInput").addEventListener("change", async e => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("not an object");
      // Keep the current pause state; an old export shouldn't silently pause or resume sorting.
      const incoming = normalizeSettings(parsed);
      for (const key of RUNTIME_FIELDS) incoming[key] = state[key];
      state = incoming;
      await flushSave();
      renderAll();
      showToast("Settings imported");
    } catch {
      showToast("That file isn't valid SiteSort JSON", true);
    } finally {
      e.target.value = "";
    }
  });

  document.addEventListener("keydown", e => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      flushSave();
    }
  });

  window.addEventListener("beforeunload", () => {
    if (saveTimer) flushSave();
  });

  browser.storage.onChanged.addListener((changes, area) => {
    const incoming = area === "local" ? changes[STORAGE_KEY]?.newValue : null;
    if (!incoming) return;
    const next = normalizeSettings(incoming);
    const nextJson = JSON.stringify(next);
    if (nextJson === lastSavedJson) return; // Echo of our own save.
    lastSavedJson = nextJson;

    if (saveTimer) {
      // The user has unsaved edits here: only take the pause state from elsewhere, keep their edits.
      for (const key of RUNTIME_FIELDS) state[key] = next[key];
      renderGlobalStatus();
      renderPreview();
      return;
    }
    state = next;
    renderAll();
  });
}

async function init() {
  hydrateIcons();
  el("brandVer").textContent = `Version ${browser.runtime.getManifest().version}`;

  const sampleSel = el("sampleSelect");
  PREVIEW_SAMPLES.forEach(s => sampleSel.add(new Option(s.label, s.id)));
  sampleSel.value = selectedSampleId;

  renderTokens();
  renderNewRuleAction();
  state = await loadSettings();
  lastSavedJson = JSON.stringify(state);
  bindEvents();
  renderAll();
  enableTransitionsAfterFirstPaint();
}

init();
