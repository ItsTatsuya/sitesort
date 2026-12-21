const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTH_FULL = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December"
];

const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;
// Most filesystems cap a single name at 255 bytes; leave headroom for " (1)" uniquify suffixes and UTF-8.
const MAX_FILENAME_LENGTH = 180;
const patternCache = new Map();

// Common two-part public suffixes so {domain} handles e.g. bbc.co.uk -> bbc.co.uk
const MULTI_PART_TLDS = new Set([
  "co.uk", "org.uk", "gov.uk", "ac.uk", "ac.jp", "co.jp", "ne.jp", "or.jp",
  "com.au", "net.au", "org.au", "co.nz", "com.br", "co.in", "net.in", "org.in",
  "com.cn", "com.tw", "com.hk", "com.sg", "co.kr", "co.za"
]);

export function sanitizeSegment(raw, fallback = "folder") {
  let s = String(raw ?? "")
    .replace(/[\x00-\x1f\x7f]/g, "")
    .replace(/[<>:"/\\|?*]+/g, "_")
    .replace(/\s+/g, " ")
    .trim();

  // Strip leading/trailing dots and spaces (invalid on Windows)
  s = s.replace(/^[.\s]+|[.\s]+$/g, "");

  if (!s || s === "." || s === "..") {
    return fallback;
  }
  if (WINDOWS_RESERVED.test(s)) {
    s = "_" + s;
  }
  // Keep segments safely under filesystem limits
  if (s.length > 120) {
    s = s.slice(0, 120).replace(/[.\s]+$/g, "");
  }
  return s || fallback;
}

export function sanitizeFilename(raw, fallback = "download") {
  const base = extractBasename(raw);
  let s = String(base || "")
    .replace(/[\x00-\x1f\x7f]/g, "")
    .replace(/[<>:"/\\|?*]+/g, "_")
    .trim()
    .replace(/^\.+|[.\s]+$/g, "");

  if (!s || s === "." || s === "..") return fallback;
  if (WINDOWS_RESERVED.test(s)) s = "_" + s;
  return truncateFilename(s, MAX_FILENAME_LENGTH);
}

/** Shorten a filename to `max` characters, keeping a short extension intact. */
export function truncateFilename(name, max) {
  const s = String(name || "");
  if (s.length <= max) return s;
  const dot = s.lastIndexOf(".");
  const ext = dot > 0 && s.length - dot <= 16 ? s.slice(dot) : "";
  const stem = s.slice(0, Math.max(1, max - ext.length)).replace(/[.\s]+$/g, "");
  return (stem || "download") + ext;
}

export function extractBasename(filePath) {
  if (!filePath) return "";
  const parts = String(filePath).split(/[\\/]/);
  return parts[parts.length - 1] || "";
}

export function isBlobOrDataUrl(url) {
  if (!url) return false;
  const lower = String(url).toLowerCase();
  return lower.startsWith("blob:") || lower.startsWith("data:");
}

export function isInternalUrl(url) {
  if (!url) return false;
  const lower = String(url).toLowerCase();
  return (
    lower.startsWith("about:") ||
    lower.startsWith("chrome:") ||
    lower.startsWith("moz-extension:") ||
    lower.startsWith("blob:moz-extension:") ||
    lower.startsWith("resource:") ||
    lower.startsWith("file:") ||
    lower.startsWith("view-source:")
  );
}

export function extractHostFromUrl(url) {
  if (!url) return "";
  try {
    const parsed = new URL(url);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.hostname || "";
    }
    // For blob:https://example.com/uuid
    if (parsed.protocol === "blob:") {
      const inner = new URL(parsed.pathname);
      if (inner.protocol === "http:" || inner.protocol === "https:") {
        return inner.hostname || "";
      }
    }
  } catch {
    return "";
  }
  return "";
}

export function deriveFilenameFromUrl(url) {
  if (!url || isBlobOrDataUrl(url)) return "download";
  try {
    const parsed = new URL(url);
    const segs = parsed.pathname.split("/").filter(Boolean);
    const last = segs.length > 0 ? decodeURIComponent(segs[segs.length - 1]) : "";
    return sanitizeFilename(last, "download");
  } catch {
    return "download";
  }
}

export function resolveSourceHost({ referrer, url, tabUrl } = {}) {
  return (
    extractHostFromUrl(referrer) ||
    extractHostFromUrl(url) ||
    extractHostFromUrl(tabUrl) ||
    ""
  );
}

export function getRootDomain(host) {
  if (!host) return "";
  // Don't split IPv4 or IPv6 literals
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(":")) {
    return host;
  }
  const parts = host.split(".").filter(Boolean);
  if (parts.length <= 2) return host;
  const lastTwo = parts.slice(-2).join(".").toLowerCase();
  if (MULTI_PART_TLDS.has(lastTwo) && parts.length >= 3) {
    return parts.slice(-3).join(".");
  }
  return parts.slice(-2).join(".");
}

export function formatHost(rawHost, settings, forceRoot = false) {
  const fallback = sanitizeSegment(settings.fallback || "_unsorted", "_unsorted");
  if (!rawHost) return fallback;

  let h = String(rawHost).trim();
  if (h.startsWith("[") && h.endsWith("]")) {
    h = h.slice(1, -1);
  }
  if (settings.stripWww && /^www\./i.test(h)) {
    h = h.slice(4);
  }
  if ((!settings.keepSub || forceRoot) && h.includes(".")) {
    h = getRootDomain(h);
  }
  if (settings.lowercase) {
    h = h.toLowerCase();
  }
  if (settings.dotStyle === "hyphen") {
    h = h.replace(/\./g, "-");
  } else if (settings.dotStyle === "underscore") {
    h = h.replace(/\./g, "_");
  }
  return sanitizeSegment(h, fallback);
}

export function matchPattern(host, pattern) {
  if (!host || !pattern) return false;
  const h = host.toLowerCase().trim();
  let p = pattern.toLowerCase().trim();
  if (!p) return false;

  // Allow users to paste a full URL as pattern
  if (p.includes("://")) {
    const parsed = extractHostFromUrl(p);
    if (parsed) p = parsed.toLowerCase();
  }
  // Strip optional path or port suffix
  p = p.split("/")[0].replace(/:\d+$/, "");
  if (!p) return false;

  if (p.startsWith("*.")) {
    const base = p.slice(2);
    return h === base || h.endsWith("." + base);
  }
  if (p.includes("*")) {
    let re = patternCache.get(p);
    if (!re) {
      const escaped = p.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
      re = new RegExp("^" + escaped + "$");
      if (patternCache.size > 200) patternCache.clear();
      patternCache.set(p, re);
    }
    return re.test(h);
  }
  return h === p || h.endsWith("." + p);
}

export function findMatchingRule(host, rules) {
  if (!host || !Array.isArray(rules)) return null;
  const cleanHost = host.replace(/^www\./i, "");
  for (const rule of rules) {
    if (!rule || rule.enabled === false) continue;
    if (matchPattern(host, rule.pattern) || matchPattern(cleanHost, rule.pattern)) {
      return rule;
    }
  }
  return null;
}

export function detectFileType(filename, types) {
  const lower = String(filename || "").toLowerCase();
  const base = extractBasename(lower);
  const dotIdx = base.lastIndexOf(".");
  const ext = dotIdx > 0 && dotIdx < base.length - 1 ? base.slice(dotIdx + 1) : "";

  if (ext && Array.isArray(types)) {
    for (const t of types) {
      if (t && t.enabled !== false && Array.isArray(t.exts) && t.exts.includes(ext)) {
        return { category: t.key, ext };
      }
    }
  }
  return { category: "Other", ext: ext || "noext" };
}

export function formatMonth(date, monthFmt) {
  const idx = date.getMonth();
  const num = String(idx + 1).padStart(2, "0");
  switch (monthFmt) {
    case "num-short": return `${num}-${MONTH_SHORT[idx]}`;
    case "short": return MONTH_SHORT[idx];
    case "full": return MONTH_FULL[idx];
    default: return num;
  }
}

export function buildRelativeDestination({
  url = "",
  referrer = "",
  tabUrl = "",
  host = "",
  filename = "",
  sizeBytes = -1,
  incognito = false,
  settings,
  date = new Date()
}) {
  const safeFile = sanitizeFilename(filename || deriveFilenameFromUrl(url), "download");
  const isBlob = isBlobOrDataUrl(url);

  if (!settings.enabled) {
    return {
      skip: true,
      reason: settings.pauseLabel ? `Paused (${settings.pauseLabel})` : "Extension paused",
      badgeKind: "warn",
      segments: [{ text: safeFile, kind: "file" }],
      folder: "",
      relativePath: safeFile,
      rule: null,
      host: ""
    };
  }

  if (incognito && !settings.privateWin) {
    return {
      skip: true,
      reason: "Private window sorting disabled",
      badgeKind: "warn",
      segments: [{ text: safeFile, kind: "file" }],
      folder: "",
      relativePath: safeFile,
      rule: null,
      host: ""
    };
  }

  if (isInternalUrl(url)) {
    return {
      skip: true,
      reason: "Internal browser URL",
      badgeKind: "warn",
      segments: [{ text: safeFile, kind: "file" }],
      folder: "",
      relativePath: safeFile,
      rule: null,
      host: ""
    };
  }

  // Firefox won't let extensions re-download page-generated blob:/data: URLs, so these can't be moved.
  if (isBlob) {
    return {
      skip: true,
      reason: "Page-generated file (blob:/data:)",
      badgeKind: "warn",
      segments: [{ text: safeFile, kind: "file" }],
      folder: "",
      relativePath: safeFile,
      rule: null,
      host: ""
    };
  }

  if (settings.minKb > 0 && sizeBytes > 0 && sizeBytes < settings.minKb * 1024) {
    return {
      skip: true,
      reason: `Below min size (${settings.minKb} KB)`,
      badgeKind: "warn",
      segments: [{ text: safeFile, kind: "file" }],
      folder: "",
      relativePath: safeFile,
      rule: null,
      host: ""
    };
  }

  const effectiveHost = host || resolveSourceHost({ referrer, url, tabUrl });
  const rule = findMatchingRule(effectiveHost, settings.rules);

  if (rule && rule.action === "ignore") {
    return {
      skip: true,
      reason: `Ignored by rule: ${rule.pattern}`,
      badgeKind: "danger",
      segments: [{ text: safeFile, kind: "file" }],
      folder: "",
      relativePath: safeFile,
      rule,
      host: effectiveHost
    };
  }

  if (settings.allowlistOnly && !rule) {
    return {
      skip: true,
      reason: effectiveHost ? "Not on allowlist" : "No site detected (allowlist mode)",
      badgeKind: "warn",
      segments: [{ text: safeFile, kind: "file" }],
      folder: "",
      relativePath: safeFile,
      rule: null,
      host: effectiveHost
    };
  }

  const tpl = (rule && rule.action === "custom" && rule.template && rule.template.trim())
    ? rule.template.trim()
    : (settings.template || "{site}").trim();

  const typeInfo = detectFileType(safeFile, settings.types);
  const siteVal = formatHost(effectiveHost, settings, false);
  const domainVal = formatHost(effectiveHost, settings, true);
  const yearVal = String(date.getFullYear());
  const monthVal = formatMonth(date, settings.monthFmt);
  const monthFullVal = MONTH_FULL[date.getMonth()];
  const dayRaw = date.getDate();
  const dayVal = settings.zeroPad ? String(dayRaw).padStart(2, "0") : String(dayRaw);

  const tokenValues = {
    "{site}": siteVal,
    "{domain}": domainVal,
    "{year}": yearVal,
    "{month}": monthVal,
    "{month_name}": monthFullVal,
    "{day}": dayVal,
    "{type}": sanitizeSegment(typeInfo.category, "Other"),
    "{ext}": sanitizeSegment(typeInfo.ext, "noext")
  };

  const folderSegments = [];

  if (settings.baseFolder && settings.baseFolder.trim()) {
    settings.baseFolder
      .split(/[\\/]/)
      .map(s => s.trim())
      .filter(Boolean)
      .forEach(part => {
        const clean = sanitizeSegment(part, "");
        if (clean) folderSegments.push({ text: clean, kind: "base" });
      });
  }

  tpl
    .split(/[\\/]/)
    .map(s => s.trim())
    .filter(Boolean)
    .forEach(part => {
      let kind = "base";
      if (/\{(site|domain)\}/.test(part)) kind = "site";
      else if (/\{(type|ext)\}/.test(part)) kind = "type";
      else if (/\{(year|month|month_name|day)\}/.test(part)) kind = "date";

      let expanded = part;
      for (const [token, val] of Object.entries(tokenValues)) {
        expanded = expanded.split(token).join(val);
      }
      const clean = sanitizeSegment(expanded, "");
      if (clean) folderSegments.push({ text: clean, kind });
    });

  const folder = folderSegments.map(s => s.text).join("/");
  const relativePath = folder ? `${folder}/${safeFile}` : safeFile;

  return {
    skip: false,
    reason: rule
      ? (rule.action === "allow" ? `Allowed: ${rule.pattern}` : `Rule match: ${rule.pattern}`)
      : "Default template",
    badgeKind: rule ? "default" : "ok",
    segments: [...folderSegments, { text: safeFile, kind: "file" }],
    folder,
    filename: safeFile,
    relativePath,
    rule,
    host: effectiveHost
  };
}

export function syncTemplateWithDateAndType(template, dateLayout, useType) {
  let parts = String(template || "")
    .split("/")
    .map(s => s.trim())
    .filter(Boolean);

  const hasType = parts.includes("{type}");
  if (useType && !hasType) {
    const siteIdx = parts.findIndex(p => p === "{site}" || p === "{domain}");
    parts.splice(siteIdx >= 0 ? siteIdx + 1 : 0, 0, "{type}");
  } else if (!useType && hasType) {
    parts = parts.filter(p => p !== "{type}");
  }

  const withoutDate = parts.filter(p => !/\{(year|month|month_name|day)\}/.test(p));
  if (dateLayout === "nested") {
    parts = [...withoutDate, "{year}", "{month}", "{day}"];
  } else if (dateLayout === "single") {
    parts = [...withoutDate, "{year}-{month}-{day}"];
  } else if (dateLayout === "ym") {
    parts = [...withoutDate, "{year}", "{month}"];
  } else {
    parts = withoutDate;
  }

  return parts.join("/") || "{site}";
}
