export const STORAGE_KEY = "sitesort_settings_v1";
export const RECENT_KEY = "sitesort_recent_v1";
export const PAUSE_ALARM_NAME = "sitesort_resume_pause";
export const MAX_RECENT_ITEMS = 20;

export const PRESETS = [
  { label: "Site / Y / M / D", tpl: "{site}/{year}/{month}/{day}", dateLayout: "nested", useType: false },
  { label: "Site / Y / M", tpl: "{site}/{year}/{month}", dateLayout: "ym", useType: false },
  { label: "Site / Y-M-D", tpl: "{site}/{year}-{month}-{day}", dateLayout: "single", useType: false },
  { label: "Site / Type / Y / M", tpl: "{site}/{type}/{year}/{month}", dateLayout: "ym", useType: true },
  { label: "Y / M / Site", tpl: "{year}/{month}/{site}", dateLayout: "ym", useType: false },
  { label: "Site only", tpl: "{site}", dateLayout: "none", useType: false }
];

export const TOKENS = [
  { token: "{site}", desc: "Website host (respects subdomain/www options)" },
  { token: "{domain}", desc: "Root domain (e.g. github.com)" },
  { token: "{year}", desc: "4-digit year (e.g. 2026)" },
  { token: "{month}", desc: "Month formatted per Month Label setting" },
  { token: "{month_name}", desc: "Full month name (e.g. December)" },
  { token: "{day}", desc: "Day of month (01–31 or 1–31)" },
  { token: "{type}", desc: "File type category (Images, Documents, etc.)" },
  { token: "{ext}", desc: "Lowercase file extension (e.g. pdf)" }
];

export const DEFAULT_TYPES = [
  { key: "Images", enabled: true, exts: ["jpg", "jpeg", "png", "webp", "gif", "svg", "avif", "heic", "bmp", "ico"] },
  { key: "Documents", enabled: true, exts: ["pdf", "doc", "docx", "txt", "md", "rtf", "odt", "xlsx", "xls", "csv", "pptx", "ppt"] },
  { key: "Archives", enabled: true, exts: ["zip", "rar", "7z", "tar", "gz", "bz2", "xz"] },
  { key: "Video", enabled: true, exts: ["mp4", "mkv", "webm", "mov", "avi", "m4v", "wmv"] },
  { key: "Audio", enabled: true, exts: ["mp3", "wav", "flac", "ogg", "m4a", "aac", "opus"] },
  { key: "Code & Installers", enabled: true, exts: ["exe", "msi", "dmg", "pkg", "deb", "rpm", "appimage", "xpi", "json", "js", "ts", "py", "html", "css"] }
];

export const DEFAULT_SETTINGS = {
  enabled: true,
  pauseUntil: 0,       // epoch ms; 0 means not timed-paused
  pauseLabel: "",      // e.g. "15m", "1h", "restart"
  baseFolder: "",      // empty = directly inside Firefox Downloads/
  template: "{site}/{year}/{month}/{day}",
  stripWww: true,
  keepSub: true,
  lowercase: true,
  dotStyle: "dot",     // "dot" | "hyphen" | "underscore"
  fallback: "_unsorted",
  dateLayout: "nested", // "nested" | "single" | "ym" | "none"
  monthFmt: "num",     // "num" | "num-short" | "short" | "full"
  useType: false,
  zeroPad: true,
  conflict: "uniquify", // "uniquify" | "overwrite" | "prompt"
  notify: true,
  privateWin: false,
  skipBlob: true,
  minKb: 0,
  rules: [
    { id: 1, enabled: true, pattern: "localhost", action: "ignore", template: "" }
  ],
  types: DEFAULT_TYPES
};

export const PREVIEW_SAMPLES = [
  { id: "arxiv", label: "www.arxiv.org — paper-2612.pdf", url: "https://www.arxiv.org/pdf/paper-2612.pdf", referrer: "", host: "www.arxiv.org", file: "paper-2612.pdf", sizeKb: 2450, isBlob: false },
  { id: "gh", label: "docs.github.com — release-v2.4.zip", url: "https://objects.githubusercontent.com/release-v2.4.zip", referrer: "https://docs.github.com/releases", host: "docs.github.com", file: "release-v2.4.zip", sizeKb: 14200, isBlob: false },
  { id: "unsplash", label: "images.unsplash.com — alpine.jpg", url: "https://images.unsplash.com/photo/alpine.jpg", referrer: "", host: "images.unsplash.com", file: "alpine.jpg", sizeKb: 3800, isBlob: false },
  { id: "yt", label: "www.youtube.com — demo-clip.mp4", url: "https://www.youtube.com/watch?v=demo", referrer: "", host: "www.youtube.com", file: "demo-clip.mp4", sizeKb: 28400, isBlob: false },
  { id: "local", label: "localhost — export.json", url: "http://localhost:3000/export.json", referrer: "", host: "localhost", file: "export.json", sizeKb: 18, isBlob: false },
  { id: "blob", label: "blob: URL — canvas-export.png", url: "blob:https://figma.com/8f12", referrer: "", host: "", file: "canvas-export.png", sizeKb: 640, isBlob: true },
  { id: "tiny", label: "www.arxiv.org — favicon.png (4 KB)", url: "https://www.arxiv.org/favicon.png", referrer: "", host: "www.arxiv.org", file: "favicon.png", sizeKb: 4, isBlob: false }
];

export function cloneDefaults() {
  return JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
}

export function normalizeSettings(raw) {
  const base = cloneDefaults();
  if (!raw || typeof raw !== "object") return base;

  const merged = {
    ...base,
    enabled: typeof raw.enabled === "boolean" ? raw.enabled : base.enabled,
    pauseUntil: Number.isFinite(raw.pauseUntil) ? raw.pauseUntil : 0,
    pauseLabel: typeof raw.pauseLabel === "string" ? raw.pauseLabel : "",
    baseFolder: typeof raw.baseFolder === "string" ? raw.baseFolder : base.baseFolder,
    template: typeof raw.template === "string" && raw.template.trim() ? raw.template : base.template,
    stripWww: typeof raw.stripWww === "boolean" ? raw.stripWww : base.stripWww,
    keepSub: typeof raw.keepSub === "boolean" ? raw.keepSub : base.keepSub,
    lowercase: typeof raw.lowercase === "boolean" ? raw.lowercase : base.lowercase,
    dotStyle: ["dot", "hyphen", "underscore"].includes(raw.dotStyle) ? raw.dotStyle : base.dotStyle,
    fallback: typeof raw.fallback === "string" ? raw.fallback : base.fallback,
    dateLayout: ["nested", "single", "ym", "none"].includes(raw.dateLayout) ? raw.dateLayout : base.dateLayout,
    monthFmt: ["num", "num-short", "short", "full"].includes(raw.monthFmt) ? raw.monthFmt : base.monthFmt,
    useType: typeof raw.useType === "boolean" ? raw.useType : base.useType,
    zeroPad: typeof raw.zeroPad === "boolean" ? raw.zeroPad : base.zeroPad,
    conflict: ["uniquify", "overwrite", "prompt"].includes(raw.conflict) ? raw.conflict : base.conflict,
    notify: typeof raw.notify === "boolean" ? raw.notify : base.notify,
    privateWin: typeof raw.privateWin === "boolean" ? raw.privateWin : base.privateWin,
    skipBlob: typeof raw.skipBlob === "boolean" ? raw.skipBlob : base.skipBlob,
    minKb: Number.isFinite(Number(raw.minKb)) ? Math.max(0, Number(raw.minKb)) : 0
  };

  if (Array.isArray(raw.rules)) {
    merged.rules = raw.rules
      .filter(r => r && typeof r.pattern === "string" && r.pattern.trim())
      .map((r, idx) => ({
        id: Number.isFinite(Number(r.id)) ? Number(r.id) : idx + 1,
        enabled: r.enabled !== false,
        pattern: r.pattern.trim(),
        action: r.action === "ignore" ? "ignore" : "custom",
        template: r.action === "ignore" ? "" : (typeof r.template === "string" ? r.template.trim() : "{site}/{year}/{month}")
      }));
  }

  if (Array.isArray(raw.types) && raw.types.length > 0) {
    merged.types = raw.types
      .filter(t => t && typeof t.key === "string" && t.key.trim())
      .map(t => ({
        key: t.key.trim(),
        enabled: t.enabled !== false,
        exts: Array.isArray(t.exts)
          ? [...new Set(t.exts.map(e => String(e).trim().toLowerCase().replace(/^\./, "")).filter(Boolean))]
          : []
      }));
  }

  return merged;
}

export async function loadSettings() {
  const data = await browser.storage.local.get(STORAGE_KEY);
  return normalizeSettings(data[STORAGE_KEY]);
}

export async function saveSettings(settings) {
  const clean = normalizeSettings(settings);
  await browser.storage.local.set({ [STORAGE_KEY]: clean });
  return clean;
}

export async function resetSettings() {
  const clean = cloneDefaults();
  await browser.storage.local.set({ [STORAGE_KEY]: clean });
  return clean;
}

export async function loadRecent() {
  const data = await browser.storage.local.get(RECENT_KEY);
  return Array.isArray(data[RECENT_KEY]) ? data[RECENT_KEY] : [];
}

export async function addRecent(entry) {
  const list = await loadRecent();
  const next = [entry, ...list.filter(item => item.id !== entry.id)].slice(0, MAX_RECENT_ITEMS);
  await browser.storage.local.set({ [RECENT_KEY]: next });
  return next;
}

export async function clearRecent() {
  await browser.storage.local.set({ [RECENT_KEY]: [] });
}
