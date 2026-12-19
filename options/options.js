import {
  PRESETS,
  PREVIEW_SAMPLES,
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

let state = null;
let selectedSampleId = PREVIEW_SAMPLES[0].id;
let toastTimer = null;

const TAB_TITLES = {
  options: "General",
  rules: "Site Rules",
  types: "File Types"
};

const el = id => document.getElementById(id);

function showToast(msg, isError = false) {
  const toast = el("saveToast");
  toast.textContent = msg;
  toast.classList.toggle("error", isError);
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), 2000);
}

function nextRuleId() {
  const max = state.rules.reduce((acc, r) => Math.max(acc, Number(r.id) || 0), 0);
  return max + 1;
}

function formatTodayBadge() {
  const now = new Date();
  el("todayBadge").textContent = now.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric"
  });
}

function switchTab(tabName) {
  el("pageTitle").textContent = TAB_TITLES[tabName] || "General";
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
  const btn = el("globalStatusBtn");
  btn.classList.toggle("paused", !state.enabled);
  el("globalStatusText").textContent = state.enabled
    ? "Auto-sort On"
    : (state.pauseLabel ? `Paused · ${state.pauseLabel}` : "Paused");
}

function renderFormValues() {
  el("templateInput").value = state.template;
  el("baseFolderInput").value = state.baseFolder;
  el("optStripWww").checked = state.stripWww;
  el("optKeepSub").checked = state.keepSub;
  el("optLowercase").checked = state.lowercase;
  el("optDotStyle").value = state.dotStyle;
  el("optFallback").value = state.fallback;
  el("optDateLayout").value = state.dateLayout;
  el("optMonthFmt").value = state.monthFmt;
  el("optUseType").checked = state.useType;
  el("optZeroPad").checked = state.zeroPad;
  el("optNotify").checked = state.notify;
  el("optPrivate").checked = state.privateWin;
  el("optSkipBlob").checked = state.skipBlob;
  el("optMinKb").value = String(state.minKb);

  document.querySelectorAll("#conflictGroup .radio-pill").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.conflict === state.conflict);
  });
}

function renderPresets() {
  const container = el("presetGroup");
  container.textContent = "";
  PRESETS.forEach(p => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "preset-btn" + (state.template.trim() === p.tpl ? " active" : "");
    btn.textContent = p.label;
    btn.addEventListener("click", () => {
      state.template = p.tpl;
      state.dateLayout = p.dateLayout;
      state.useType = p.useType;
      renderFormValues();
      renderPresets();
      renderPreview();
    });
    container.appendChild(btn);
  });
}

function renderTokens() {
  const row = el("tokenRow");
  while (row.children.length > 1) row.removeChild(row.lastChild);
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
    });
    row.appendChild(btn);
  });
}

function renderPreview() {
  const sample = PREVIEW_SAMPLES.find(s => s.id === selectedSampleId) || PREVIEW_SAMPLES[0];
  const now = new Date();

  const res = buildRelativeDestination({
    url: sample.url,
    referrer: sample.referrer,
    host: sample.host,
    filename: sample.file,
    sizeBytes: sample.sizeKb * 1024,
    settings: state,
    date: now
  });

  const bar = el("pathBar");
  bar.textContent = "";

  const allSegs = [{ text: "Downloads", kind: "root" }, ...res.segments];
  allSegs.forEach((seg, idx) => {
    if (idx > 0) {
      const sep = document.createElement("span");
      sep.className = "path-sep";
      sep.textContent = "/";
      bar.appendChild(sep);
    }
    const part = document.createElement("span");
    part.className = "path-seg " + (res.skip && seg.kind !== "root" ? "ignored" : seg.kind);
    part.textContent = seg.text;
    bar.appendChild(part);
  });

  el("previewSource").textContent = sample.referrer || sample.url;

  const badge = el("previewBadge");
  badge.className = "preview-note " + (
    res.badgeKind === "warn" ? "warn" :
    res.badgeKind === "danger" ? "danger" :
    res.badgeKind === "ok" ? "ok" : ""
  );

  if (res.rule) {
    badge.textContent = res.rule.action === "ignore"
      ? `${res.reason} · edit`
      : `${res.reason} (${res.rule.template})`;
    badge.classList.add("clickable");
    badge.onclick = () => switchTab("rules");
  } else {
    badge.textContent = res.reason;
    badge.classList.remove("clickable");
    badge.onclick = null;
  }

  const strip = el("treeStrip");
  strip.textContent = "";
  const compareSamples = [PREVIEW_SAMPLES[1], PREVIEW_SAMPLES[2], PREVIEW_SAMPLES[4]];
  compareSamples.forEach(s => {
    const r = buildRelativeDestination({
      url: s.url,
      referrer: s.referrer,
      host: s.host,
      filename: s.file,
      sizeBytes: s.sizeKb * 1024,
      settings: state,
      date: now
    });
    const row = document.createElement("div");
    row.className = "tree-row";
    const fileSpan = document.createElement("span");
    fileSpan.className = "tree-file";
    fileSpan.textContent = s.file;
    const destSpan = document.createElement("span");
    destSpan.className = "tree-dest";
    destSpan.textContent = r.skip ? `→ Downloads/ (ignored)` : `→ ${r.folder}/`;
    row.append(fileSpan, destSpan);
    strip.appendChild(row);
  });
}

function renderRules() {
  const body = el("rulesBody");
  body.textContent = "";
  el("rulesCount").textContent = String(state.rules.length);

  if (state.rules.length === 0) {
    const tr = document.createElement("tr");
    const td = document.createElement("td");
    td.colSpan = 5;
    td.className = "empty-cell";
    td.textContent = "No site rules yet. Every download uses your default template.";
    tr.appendChild(td);
    body.appendChild(tr);
    return;
  }

  state.rules.forEach(rule => {
    const tr = document.createElement("tr");

    const tdOn = document.createElement("td");
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.className = "check";
    cb.checked = rule.enabled !== false;
    cb.addEventListener("change", async () => {
      rule.enabled = cb.checked;
      await persist("Rule updated");
      renderPreview();
    });
    tdOn.appendChild(cb);

    const tdPat = document.createElement("td");
    tdPat.className = "mono-cell";
    tdPat.textContent = rule.pattern;

    const tdAct = document.createElement("td");
    const act = document.createElement("span");
    act.className = "action-text" + (rule.action === "ignore" ? " ignore" : "");
    act.textContent = rule.action === "ignore" ? "Ignore" : "Custom";
    tdAct.appendChild(act);

    const tdTpl = document.createElement("td");
    tdTpl.className = "mono-cell";
    tdTpl.textContent = rule.action === "ignore" ? "Downloads root" : rule.template;

    const tdDel = document.createElement("td");
    tdDel.style.textAlign = "right";
    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "btn danger";
    delBtn.textContent = "Remove";
    delBtn.addEventListener("click", async () => {
      state.rules = state.rules.filter(r => r.id !== rule.id);
      await persist("Rule removed");
      renderRules();
      renderPreview();
    });
    tdDel.appendChild(delBtn);

    tr.append(tdOn, tdPat, tdAct, tdTpl, tdDel);
    body.appendChild(tr);
  });
}

function renderTypes() {
  const testName = el("testExtInput").value.trim();
  const match = detectFileType(testName, state.types);
  el("testExtResult").textContent = `Matches: ${match.category}`;

  const list = el("typeGrid");
  list.textContent = "";

  state.types.forEach(typeObj => {
    const row = document.createElement("div");
    row.className = "type-row" + (match.category === typeObj.key ? " matched" : "");

    const head = document.createElement("label");
    head.className = "type-head";
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.className = "check";
    cb.checked = typeObj.enabled !== false;
    cb.addEventListener("change", async () => {
      typeObj.enabled = cb.checked;
      await persist("Saved");
      renderTypes();
      renderPreview();
    });
    const name = document.createElement("span");
    name.className = "type-name";
    name.textContent = typeObj.key;
    head.append(cb, name);

    const body = document.createElement("div");
    body.className = "type-body";

    const extList = document.createElement("div");
    extList.className = "ext-list";
    typeObj.exts.forEach(ext => {
      const chip = document.createElement("span");
      chip.className = "ext-chip";
      chip.append(document.createTextNode(`.${ext} `));
      const rm = document.createElement("button");
      rm.type = "button";
      rm.textContent = "×";
      rm.setAttribute("aria-label", `Remove .${ext}`);
      rm.addEventListener("click", async () => {
        typeObj.exts = typeObj.exts.filter(x => x !== ext);
        await persist("Removed");
        renderTypes();
        renderPreview();
      });
      chip.appendChild(rm);
      extList.appendChild(chip);
    });

    const addRow = document.createElement("div");
    addRow.className = "ext-add";
    const inp = document.createElement("input");
    inp.type = "text";
    inp.className = "input mono";
    inp.placeholder = "Add extension";
    const addBtn = document.createElement("button");
    addBtn.type = "button";
    addBtn.className = "btn sm";
    addBtn.textContent = "Add";

    const doAdd = async () => {
      const clean = inp.value.trim().toLowerCase().replace(/^\./, "");
      if (!clean || typeObj.exts.includes(clean)) return;
      typeObj.exts.push(clean);
      inp.value = "";
      await persist("Added");
      renderTypes();
      renderPreview();
    };
    addBtn.addEventListener("click", doAdd);
    inp.addEventListener("keydown", e => {
      if (e.key === "Enter") {
        e.preventDefault();
        doAdd();
      }
    });
    addRow.append(inp, addBtn);

    body.append(extList, addRow);
    row.append(head, body);
    list.appendChild(row);
  });
}

async function persist(toastMsg = "Saved") {
  state = await saveSettings(state);
  renderGlobalStatus();
  showToast(toastMsg);
}

function bindEvents() {
  document.querySelectorAll(".nav-item").forEach(btn => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });

  el("globalStatusBtn").addEventListener("click", async () => {
    if (state.enabled) {
      const res = await browser.runtime.sendMessage({ type: "sitesort:pause", label: "manual", durationMs: 0 });
      if (res?.settings) state = res.settings;
    } else {
      const res = await browser.runtime.sendMessage({ type: "sitesort:resume" });
      if (res?.settings) state = res.settings;
    }
    renderGlobalStatus();
    renderPreview();
    showToast(state.enabled ? "Auto-sort On" : "Paused");
  });

  el("sampleSelect").addEventListener("change", e => {
    selectedSampleId = e.target.value;
    renderPreview();
  });

  el("templateInput").addEventListener("input", e => {
    state.template = e.target.value;
    state.useType = state.template.includes("{type}");
    el("optUseType").checked = state.useType;
    renderPresets();
    renderPreview();
  });

  el("baseFolderInput").addEventListener("input", e => {
    state.baseFolder = e.target.value;
    renderPreview();
  });

  el("optStripWww").addEventListener("change", e => { state.stripWww = e.target.checked; renderPreview(); });
  el("optKeepSub").addEventListener("change", e => { state.keepSub = e.target.checked; renderPreview(); });
  el("optLowercase").addEventListener("change", e => { state.lowercase = e.target.checked; renderPreview(); });
  el("optDotStyle").addEventListener("change", e => { state.dotStyle = e.target.value; renderPreview(); });
  el("optFallback").addEventListener("input", e => { state.fallback = e.target.value; renderPreview(); });
  el("optMonthFmt").addEventListener("change", e => { state.monthFmt = e.target.value; renderPreview(); });
  el("optZeroPad").addEventListener("change", e => { state.zeroPad = e.target.checked; renderPreview(); });
  el("optNotify").addEventListener("change", e => { state.notify = e.target.checked; });
  el("optPrivate").addEventListener("change", e => { state.privateWin = e.target.checked; });
  el("optSkipBlob").addEventListener("change", e => { state.skipBlob = e.target.checked; renderPreview(); });
  el("optMinKb").addEventListener("input", e => {
    state.minKb = Math.max(0, Number(e.target.value) || 0);
    renderPreview();
  });

  el("optDateLayout").addEventListener("change", e => {
    state.dateLayout = e.target.value;
    state.template = syncTemplateWithDateAndType(state.template, state.dateLayout, state.useType);
    el("templateInput").value = state.template;
    renderPresets();
    renderPreview();
  });

  el("optUseType").addEventListener("change", e => {
    state.useType = e.target.checked;
    state.template = syncTemplateWithDateAndType(state.template, state.dateLayout, state.useType);
    el("templateInput").value = state.template;
    renderPresets();
    renderPreview();
  });

  document.querySelectorAll("#conflictGroup .radio-pill").forEach(btn => {
    btn.addEventListener("click", () => {
      state.conflict = btn.dataset.conflict;
      document.querySelectorAll("#conflictGroup .radio-pill").forEach(b => b.classList.toggle("active", b === btn));
    });
  });

  el("newRuleAction").addEventListener("change", e => {
    el("newRuleTemplate").disabled = e.target.value === "ignore";
  });

  el("addRuleBtn").addEventListener("click", async () => {
    const pattern = el("newRulePattern").value.trim();
    if (!pattern) {
      showToast("Enter a pattern", true);
      return;
    }
    const action = el("newRuleAction").value === "ignore" ? "ignore" : "custom";
    const template = action === "ignore"
      ? ""
      : (el("newRuleTemplate").value.trim() || "{site}/{year}/{month}");

    state.rules.unshift({ id: nextRuleId(), enabled: true, pattern, action, template });
    el("newRulePattern").value = "";
    await persist("Rule added");
    renderRules();
    renderPreview();
  });

  el("testExtInput").addEventListener("input", renderTypes);

  el("saveBtn").addEventListener("click", () => persist("Saved"));

  el("resetBtn").addEventListener("click", async () => {
    state = await resetSettings();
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
    URL.revokeObjectURL(url);
    showToast("Exported");
  });

  el("importBtn").addEventListener("click", () => el("importFileInput").click());
  el("importFileInput").addEventListener("change", async e => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      state = await saveSettings(normalizeSettings(parsed));
      renderAll();
      showToast("Imported");
    } catch {
      showToast("Invalid JSON", true);
    } finally {
      e.target.value = "";
    }
  });

  document.addEventListener("keydown", e => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      persist("Saved");
    }
  });

  browser.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes[STORAGE_KEY]?.newValue) {
      state = normalizeSettings(changes[STORAGE_KEY].newValue);
      renderAll();
    }
  });
}

function renderAll() {
  renderGlobalStatus();
  renderFormValues();
  renderPresets();
  renderPreview();
  renderRules();
  renderTypes();
}

async function init() {
  const sampleSel = el("sampleSelect");
  PREVIEW_SAMPLES.forEach(s => {
    sampleSel.add(new Option(s.label, s.id));
  });
  sampleSel.value = selectedSampleId;

  formatTodayBadge();
  renderTokens();
  state = await loadSettings();
  bindEvents();
  renderAll();
}

init();
