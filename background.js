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
  truncateFilename,
  isInternalUrl,
  resolveSourceHost
} from "./shared/path-engine.js";

// Track downloads initiated by this extension so we never cancel/re-download in a loop.
const ownDownloadIds = new Set();
const waitingForMeta = new Map(); // downloadId -> { item, filename, timer }
const handledIds = new Set();
// newDownloadId -> originalDownloadId, for originals that finished before we could cancel them.
// The original file is only deleted once the sorted copy has completed successfully.
// Mirrored to storage.session because the event page can be suspended mid-download.
const REPLACING_KEY = "sitesort_replacing_v1";
const replacingCompleted = new Map();
const sessionStore = browser.storage.session || null;
const replacingLoaded = (async () => {
  try {
    const data = await sessionStore?.get(REPLACING_KEY);
    for (const [newId, originalId] of Object.entries(data?.[REPLACING_KEY] || {})) {
      replacingCompleted.set(Number(newId), originalId);
    }
  } catch {
    // storage.session unavailable; fall back to in-memory only.
  }
})();

function persistReplacing() {
  if (!sessionStore) return;
  sessionStore.set({ [REPLACING_KEY]: Object.fromEntries(replacingCompleted) }).catch(() => {});
}
let cachedSettings = null;

// Warm cache immediately and keep it synced so onCreated avoids unnecessary storage latency.
loadSettings().then(s => { cachedSettings = s; }).catch(() => {});
browser.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes[STORAGE_KEY]?.newValue) {
    cachedSettings = normalizeSettings(changes[STORAGE_KEY].newValue);
  }
});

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

const WIN_MAX_PATH = 259;
const UNIQUIFY_ROOM = 6; // room for Firefox's " (12)" rename suffix
const MIN_NAME_CHARS = 16;
let platformOsPromise = null;

function isWindows() {
  platformOsPromise ??= browser.runtime.getPlatformInfo().then(info => info.os === "win").catch(() => false);
  return platformOsPromise;
}

async function getActiveTabUrl() {
  try {
    const tabs = await browser.tabs.query({ active: true, lastFocusedWindow: true });
    return tabs?.[0]?.url || "";
  } catch {
    return "";
  }
}

// Firefox stamps every download started through downloads.download() with byExtensionId.
// Matching on that (not on the URL) means a user downloading the same URL twice is never mistaken
// for one of our own sorted copies.
async function isOwnDownload(item) {
  if (!item) return true;
  if (ownDownloadIds.has(item.id)) return true;
  let by = item.byExtensionId;
  if (by === undefined) {
    const [fresh] = await browser.downloads.search({ id: item.id }).catch(() => []);
    by = fresh?.byExtensionId;
  }
  if (by && by === browser.runtime.id) {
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
  if (await isOwnDownload(item)) return;
  if (item.state === "interrupted") return;
  if (!item.url || isInternalUrl(item.url)) return;
  // Firefox refuses downloads.download() for page-generated blob:/data: URLs ("Access denied"),
  // so they can never be re-saved elsewhere. Leave them where Firefox put them.
  if (isBlobOrDataUrl(item.url)) return;

  const settings = await getActiveSettings();
  if (!settings.enabled) return;
  if (item.incognito && !settings.privateWin) return;

  // Prefer the real filename reported by Firefox; fall back to URL-derived name.
  const rawFilename = explicitFilename || item.filename || "";
  if (!rawFilename) {
    deferUntilFilename(item, rawFilename);
    return;
  }

  let knownSize = getKnownSizeBytes(item);
  // Firefox does not emit fileSize/totalBytes in downloads.onChanged deltas,
  // so when minKb filtering is enabled and size is not yet known, poll briefly.
  if (settings.minKb > 0 && knownSize <= 0) {
    const probed = await resolveKnownSizeQuickly(item.id, knownSize, settings.minKb * 1024);
    knownSize = probed.size;
    if (probed.latest) {
      item = { ...item, ...probed.latest };
    }
    if (probed.state !== "in_progress" && probed.state !== "complete") return;
    if (knownSize <= 0) return;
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

  // Windows paths are limited to 260 characters. Firefox already shortened the original's name to fit
  // the Downloads folder; the extra subfolders can push the sorted copy over the limit, so trim again.
  if (await isWindows()) {
    const absolute = String(item.filename || "");
    const rootLen = Math.max(absolute.lastIndexOf("\\"), absolute.lastIndexOf("/"));
    if (rootLen > 0) {
      const budget = WIN_MAX_PATH - rootLen - 1 - dest.folder.length - 1 - UNIQUIFY_ROOM;
      if (budget < MIN_NAME_CHARS) return; // Folder too deep for this drive: leave the file where it is.
      if (dest.filename.length > budget) {
        dest.filename = truncateFilename(dest.filename, budget);
        dest.relativePath = `${dest.folder}/${dest.filename}`;
      }
    }
  }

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

  // Never cancel the original first: some URLs can't be fetched twice (POST forms, one-time or
  // expiring links, auth redirects). Start the sorted copy, check the server really is sending the
  // same file, and only then drop the original. If anything goes wrong the original is untouched.

  let newId;
  try {
    newId = await browser.downloads.download(downloadOptions);
  } catch (err) {
    console.warn("[SiteSort] Could not start sorted copy; leaving the original alone:", err);
    return;
  }
  if (typeof newId !== "number") return;
  ownDownloadIds.add(newId);

  const verdict = await waitForCopyToStart(newId, item.id);
  if (verdict === "failed") {
    await discardCopy(newId);
    return;
  }

  if (verdict === "started") {
    // The copy is flowing: stop the original (if it's still running) and drop its list entry.
    try {
      await browser.downloads.cancel(item.id);
    } catch {
      // Already finished or gone.
    }
  }

  // If the original already finished (or we couldn't tell yet), its file sits in the Downloads root.
  // Keep it until the sorted copy completes, then remove it; if the copy fails it stays put.
  const [original] = await browser.downloads.search({ id: item.id }).catch(() => []);
  if (original && original.state !== "interrupted") {
    replacingCompleted.set(newId, item.id);
    persistReplacing();
    // The copy may have completed while we were looking.
    const [copy] = await browser.downloads.search({ id: newId }).catch(() => []);
    if (copy?.state === "complete") await finishReplacingCompleted(newId, true);
    else if (copy?.state === "interrupted") await finishReplacingCompleted(newId, false);
  } else {
    try {
      await browser.downloads.erase({ id: item.id });
    } catch {
      // Safe to ignore if already removed.
    }
  }

  await addRecent({
    id: newId,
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

const COPY_START_POLL_MS = 50;
const COPY_START_TIMEOUT_MS = 20000;

function baseMime(mime) {
  return String(mime || "").split(";")[0].trim().toLowerCase();
}

/**
 * Watch the sorted copy until the server has answered.
 * "started": response is flowing and looks like the same file.
 * "failed": the request errored (HTTP 4xx/5xx, network) or the server sent something else
 *           (e.g. an HTML error page instead of the CSV a POST form produced).
 * "unknown": no answer yet after the timeout; both keep running and the original is
 *            only removed once the copy completes.
 */
async function waitForCopyToStart(newId, originalId) {
  const deadline = Date.now() + COPY_START_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const [copy] = await browser.downloads.search({ id: newId }).catch(() => []);
    if (!copy || copy.state === "interrupted") return "failed";
    const responded = copy.state === "complete" || copy.bytesReceived > 0 || copy.totalBytes > 0 || Boolean(copy.mime);
    if (responded) {
      const [original] = await browser.downloads.search({ id: originalId }).catch(() => []);
      const a = baseMime(original?.mime);
      const b = baseMime(copy.mime);
      if (a && b && a !== b) return "failed";
      return "started";
    }
    await new Promise(resolve => setTimeout(resolve, COPY_START_POLL_MS));
  }
  return "unknown";
}

async function discardCopy(newId) {
  try {
    await browser.downloads.cancel(newId);
  } catch {
    // Already stopped.
  }
  try {
    await browser.downloads.removeFile(newId);
  } catch {
    // No file was written.
  }
  try {
    await browser.downloads.erase({ id: newId });
  } catch {
    // Already gone.
  }
  ownDownloadIds.delete(newId);
}

browser.downloads.onCreated.addListener(item => {
  processDownload(item).catch(err => console.error("[SiteSort] onCreated error:", err));
});

async function finishReplacingCompleted(newId, succeeded) {
  await replacingLoaded;
  const originalId = replacingCompleted.get(newId);
  if (originalId === undefined) return;
  replacingCompleted.delete(newId);
  persistReplacing();
  if (!succeeded) {
    // Keep the unsorted original rather than losing the file; clean up the failed copy's entry.
    await discardCopy(newId);
    return;
  }
  try {
    await browser.downloads.cancel(originalId);
  } catch {
    // Original already finished: its file is removed below.
  }
  try {
    await browser.downloads.removeFile(originalId);
  } catch {
    // File may already be gone or locked; still drop the list entry below.
  }
  try {
    await browser.downloads.erase({ id: originalId });
  } catch {
    // Safe to ignore if already removed.
  }
}

function forgetDownload(id) {
  ownDownloadIds.delete(id);
  handledIds.delete(id);
  clearPendingMeta(id);
}

browser.downloads.onChanged.addListener(delta => {
  const finalState = delta.state?.current;
  if (finalState === "complete" || finalState === "interrupted") {
    // Checked via the map (not just memory) so a suspended event page still cleans up.
    finishReplacingCompleted(delta.id, finalState === "complete").catch(() => {});
    if (ownDownloadIds.has(delta.id)) {
      // Our own re-download is done; nothing else will ever ask about it.
      ownDownloadIds.delete(delta.id);
      return;
    }
  }

  const pending = waitingForMeta.get(delta.id);
  if (!pending) {
    if (delta.state?.current === "complete" || delta.state?.current === "interrupted") {
      handledIds.delete(delta.id);
    }
    return;
  }

  if (delta.state?.current === "interrupted") {
    clearPendingMeta(delta.id);
    return;
  }

  if (delta.state?.current === "complete" && !delta.filename?.current) {
    // Finished before Firefox reported a filename: look it up and sort it anyway.
    clearPendingMeta(delta.id);
    browser.downloads.search({ id: delta.id })
      .then(([fresh]) => {
        if (fresh) return processDownload({ ...pending.item, ...fresh }, fresh.filename || "");
        return undefined;
      })
      .catch(err => console.error("[SiteSort] onChanged error:", err));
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

browser.downloads.onErased.addListener(forgetDownload);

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
