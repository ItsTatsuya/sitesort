import {
  PAUSE_ALARM_NAME,
  STORAGE_KEY,
  addRecent,
  loadSettings,
  normalizeSettings,
  saveSettings
} from "./shared/defaults.js";
import {
  buildRelativeDestination,
  deriveFilenameFromUrl,
  extractBasename,
  isBlobOrDataUrl,
  isInternalUrl,
  resolveSourceHost
} from "./shared/path-engine.js";

// Track downloads initiated by this extension so we never cancel/re-download in a loop.
const ownDownloadIds = new Set();
const pendingOwnUrls = new Map(); // url -> [{ expiresAt }]
const waitingForMeta = new Map(); // downloadId -> { item, filename, timer }
const handledIds = new Set();
let cachedSettings = null;

// Warm cache immediately and keep it synced so onCreated avoids unnecessary storage latency.
loadSettings().then(s => { cachedSettings = s; }).catch(() => {});
browser.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes[STORAGE_KEY]?.newValue) {
    cachedSettings = normalizeSettings(changes[STORAGE_KEY].newValue);
  }
});

const PENDING_TTL_MS = 15000;
const SIZE_POLL_INTERVAL_MS = 15;
const SIZE_POLL_MAX_ATTEMPTS = 16;

function getKnownSizeBytes(item) {
  if (typeof item?.fileSize === "number" && item.fileSize > 0) return item.fileSize;
  if (typeof item?.totalBytes === "number" && item.totalBytes > 0) return item.totalBytes;
  return -1;
}

function clearPendingMeta(id) {
  const entry = waitingForMeta.get(id);
  if (entry?.timer) clearTimeout(entry.timer);
  waitingForMeta.delete(id);
}

function deferUntilFilename(item, rawFilename) {
  const existing = waitingForMeta.get(item.id);
  const merged = {
    ...(existing?.item || item),
    ...item,
    filename: rawFilename || existing?.filename || item.filename || ""
  };
  if (existing?.timer) clearTimeout(existing.timer);
  waitingForMeta.set(item.id, { item: merged, filename: merged.filename, timer: null });
}

async function resolveKnownSizeQuickly(id, initialSize, minBytes) {
  if (initialSize > 0) return { size: initialSize, state: "in_progress", latest: null };
  for (let attempt = 0; attempt < SIZE_POLL_MAX_ATTEMPTS; attempt++) {
    try {
      const [fresh] = await browser.downloads.search({ id });
      if (!fresh) return { size: -1, state: "missing", latest: null };
      const sz = getKnownSizeBytes(fresh);
      const recv = typeof fresh.bytesReceived === "number" && fresh.bytesReceived > 0 ? fresh.bytesReceived : 0;
      if (sz > 0 || (minBytes > 0 && recv >= minBytes) || fresh.state !== "in_progress") {
        return { size: sz > 0 ? sz : recv, state: fresh.state, latest: fresh };
      }
    } catch {
      return { size: -1, state: "error", latest: null };
    }
    await new Promise(resolve => setTimeout(resolve, SIZE_POLL_INTERVAL_MS));
  }
  return { size: -1, state: "in_progress", latest: null };
}

function prunePending() {
  const now = Date.now();
  for (const [url, list] of pendingOwnUrls.entries()) {
    const alive = list.filter(entry => entry.expiresAt > now);
    if (alive.length > 0) pendingOwnUrls.set(url, alive);
    else pendingOwnUrls.delete(url);
  }
}

function registerPendingOwnUrl(url) {
  prunePending();
  const list = pendingOwnUrls.get(url) || [];
  list.push({ expiresAt: Date.now() + PENDING_TTL_MS });
  pendingOwnUrls.set(url, list);
}

function consumePendingOwnUrl(url) {
  prunePending();
  const list = pendingOwnUrls.get(url);
  if (!list || list.length === 0) return false;
  list.shift();
  if (list.length === 0) pendingOwnUrls.delete(url);
  return true;
}

async function getActiveSettings() {
  const settings = cachedSettings || await loadSettings();
  cachedSettings = settings;
  if (!settings.enabled && settings.pauseUntil > 0 && Date.now() >= settings.pauseUntil) {
    settings.enabled = true;
    settings.pauseUntil = 0;
    settings.pauseLabel = "";
    cachedSettings = await saveSettings(settings);
    await browser.alarms.clear(PAUSE_ALARM_NAME);
  }
  return cachedSettings;
}

async function getActiveTabUrl() {
  try {
    const tabs = await browser.tabs.query({ active: true, lastFocusedWindow: true });
    return tabs?.[0]?.url || "";
  } catch {
    return "";
  }
}

function isOwnDownload(item) {
  if (!item) return true;
  if (ownDownloadIds.has(item.id)) return true;
  if (item.byExtensionId && item.byExtensionId === browser.runtime.id) {
    if (item.url) consumePendingOwnUrl(item.url);
    ownDownloadIds.add(item.id);
    return true;
  }
  if (item.url && consumePendingOwnUrl(item.url)) {
    ownDownloadIds.add(item.id);
    return true;
  }
  return false;
}

async function showSortedNotification(filename, folder) {
  try {
    await browser.notifications.create({
      type: "basic",
      iconUrl: browser.runtime.getURL("icons/icon-48.png"),
      title: "SiteSort",
      message: `${filename}\n→ Downloads/${folder}/`
    });
  } catch {
    // Notifications may be disabled by OS/user; ignore silently.
  }
}

async function processDownload(item, explicitFilename = "") {
  if (!item || handledIds.has(item.id)) return;
  if (isOwnDownload(item)) return;
  if (item.state === "complete" || item.state === "interrupted") return;
  if (!item.url || isInternalUrl(item.url)) return;

  const settings = await getActiveSettings();
  if (!settings.enabled) return;
  if (item.incognito && !settings.privateWin) return;
  if (isBlobOrDataUrl(item.url) && settings.skipBlob) return;

  // Prefer the real filename reported by Firefox; fall back to URL-derived name.
  const rawFilename = explicitFilename || item.filename || "";
  if (!rawFilename && !isBlobOrDataUrl(item.url)) {
    deferUntilFilename(item, rawFilename);
    return;
  }

  let knownSize = getKnownSizeBytes(item);
  // Firefox does not emit fileSize/totalBytes in downloads.onChanged deltas,
  // so when minKb filtering is enabled and size is not yet known, poll briefly.
  if (settings.minKb > 0 && knownSize <= 0 && !isBlobOrDataUrl(item.url)) {
    const probed = await resolveKnownSizeQuickly(item.id, knownSize, settings.minKb * 1024);
    knownSize = probed.size;
    if (probed.latest) {
      item = { ...item, ...probed.latest };
    }
    if (probed.state !== "in_progress" || knownSize <= 0) {
      return;
    }
  }

  handledIds.add(item.id);
  clearPendingMeta(item.id);

  // Use referrer or download URL first; query active tab only if neither gives a host.
  let tabUrl = "";
  if (!resolveSourceHost({ referrer: item.referrer, url: item.url })) {
    tabUrl = await getActiveTabUrl();
  }

  const dest = buildRelativeDestination({
    url: item.url,
    referrer: item.referrer || "",
    tabUrl,
    filename: rawFilename || deriveFilenameFromUrl(item.url),
    sizeBytes: knownSize,
    incognito: Boolean(item.incognito),
    settings,
    date: new Date()
  });

  if (dest.skip || !dest.folder) return;

  const downloadOptions = {
    url: item.url,
    filename: dest.relativePath,
    saveAs: settings.conflict === "prompt"
  };

  // conflictAction is only valid when saveAs is false in Firefox.
  if (settings.conflict !== "prompt") {
    downloadOptions.conflictAction = settings.conflict === "overwrite" ? "overwrite" : "uniquify";
  }

  if (item.incognito) {
    downloadOptions.incognito = true;
  }

  try {
    await browser.downloads.cancel(item.id);
  } catch {
    // Original may have already been canceled or transitioned state.
  }

  registerPendingOwnUrl(item.url);

  let newId;
  try {
    newId = await browser.downloads.download(downloadOptions);
    if (typeof newId === "number") {
      ownDownloadIds.add(newId);
    }
  } catch (err) {
    // Consume unused guard token on failure so subsequent retries aren't skipped.
    consumePendingOwnUrl(item.url);
    console.warn("[SiteSort] Could not restart download in target folder:", err);
    return;
  }

  // Remove the canceled original entry so the downloads shelf stays clean.
  try {
    await browser.downloads.erase({ id: item.id });
  } catch {
    // Safe to ignore if already removed.
  }

  await addRecent({
    id: newId ?? item.id,
    filename: extractBasename(dest.filename),
    folder: dest.folder,
    relativePath: dest.relativePath,
    url: item.url,
    host: dest.host || "",
    rulePattern: dest.rule ? dest.rule.pattern : "",
    timestamp: Date.now()
  });

  if (settings.notify) {
    await showSortedNotification(dest.filename, dest.folder);
  }
}

browser.downloads.onCreated.addListener(item => {
  processDownload(item).catch(err => console.error("[SiteSort] onCreated error:", err));
});

browser.downloads.onChanged.addListener(delta => {
  const pending = waitingForMeta.get(delta.id);
  if (!pending) {
    if (delta.state?.current === "complete" || delta.state?.current === "interrupted") {
      handledIds.delete(delta.id);
    }
    return;
  }

  if (delta.state?.current === "complete" || delta.state?.current === "interrupted") {
    clearPendingMeta(delta.id);
    return;
  }

  if (delta.filename?.current) {
    const updated = { ...pending.item, filename: delta.filename.current };
    clearPendingMeta(delta.id);
    processDownload(updated, delta.filename.current).catch(err =>
      console.error("[SiteSort] onChanged error:", err)
    );
  }
});

browser.alarms.onAlarm.addListener(async alarm => {
  if (alarm.name !== PAUSE_ALARM_NAME) return;
  const settings = await loadSettings();
  if (!settings.enabled && settings.pauseUntil > 0 && Date.now() >= settings.pauseUntil) {
    settings.enabled = true;
    settings.pauseUntil = 0;
    settings.pauseLabel = "";
    await saveSettings(settings);
  }
});

browser.runtime.onStartup.addListener(async () => {
  const settings = await loadSettings();
  if (settings.pauseLabel === "restart" || (settings.pauseUntil > 0 && Date.now() >= settings.pauseUntil)) {
    settings.enabled = true;
    settings.pauseUntil = 0;
    settings.pauseLabel = "";
    await saveSettings(settings);
    await browser.alarms.clear(PAUSE_ALARM_NAME);
  }
});

browser.runtime.onInstalled.addListener(async () => {
  const settings = await loadSettings();
  await saveSettings(settings);
});

browser.runtime.onMessage.addListener(async msg => {
  if (!msg || typeof msg !== "object") return undefined;

  if (msg.type === "sitesort:pause") {
    const settings = await loadSettings();
    const label = msg.label || "";
    const durationMs = Number(msg.durationMs) || 0;
    settings.enabled = false;
    settings.pauseLabel = label;
    settings.pauseUntil = durationMs > 0 ? Date.now() + durationMs : 0;
    await saveSettings(settings);
    await browser.alarms.clear(PAUSE_ALARM_NAME);
    if (durationMs > 0) {
      await browser.alarms.create(PAUSE_ALARM_NAME, { when: settings.pauseUntil });
    }
    return { ok: true, settings };
  }

  if (msg.type === "sitesort:resume") {
    const settings = await loadSettings();
    settings.enabled = true;
    settings.pauseUntil = 0;
    settings.pauseLabel = "";
    await saveSettings(settings);
    await browser.alarms.clear(PAUSE_ALARM_NAME);
    return { ok: true, settings };
  }

  if (msg.type === "sitesort:openOptions") {
    await browser.runtime.openOptionsPage();
    return { ok: true };
  }

  return undefined;
});
