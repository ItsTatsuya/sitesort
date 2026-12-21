// Small DOM helpers shared by the popup and the options page.
// Icons are built with createElementNS (no innerHTML) so nothing untrusted is ever parsed as markup.

const SVG_NS = "http://www.w3.org/2000/svg";

const ICON_PATHS = {
  folder: ["M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"],
  sliders: ["M4 6h9", "M17 6h3", "M4 12h3", "M11 12h9", "M4 18h11", "M19 18h1", "M15 4v4", "M9 10v4", "M17 16v4"],
  globe: ["M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z", "M3 12h18", "M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z"],
  file: ["M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z", "M14 3v5h5"],
  trash: ["M4 7h16", "M10 11v6", "M14 11v6", "M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12", "M9 7V4h6v3"],
  gear: ["M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z", "M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"],
  check: ["M5 12.5l4.5 4.5L19 7.5"],
  plus: ["M12 5v14", "M5 12h14"],
  download: ["M12 4v11", "M7 10l5 5 5-5", "M5 20h14"],
  upload: ["M12 20V9", "M7 14l5-5 5 5", "M5 4h14"],
  reset: ["M4 12a8 8 0 1 0 2.4-5.7", "M4 4v4h4"],
  arrow: ["M5 12h14", "M13 6l6 6-6 6"],
  pause: ["M9 5v14", "M15 5v14"],
  x: ["M6 6l12 12", "M18 6L6 18"]
};

export function icon(name, size = 16) {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("ic");
  for (const d of ICON_PATHS[name] || []) {
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", d);
    svg.appendChild(path);
  }
  return svg;
}

/** Replace every <svg data-icon="name"> placeholder in the document with a real icon. */
export function hydrateIcons(root = document) {
  root.querySelectorAll("[data-icon]").forEach(node => {
    const size = Number(node.getAttribute("data-size")) || 16;
    const svg = icon(node.getAttribute("data-icon"), size);
    node.replaceWith(svg);
  });
}

/**
 * Render path segments from buildRelativeDestination() as breadcrumb chips.
 * When `skipped` is true the folder chips are struck through and only the file name stays.
 */
export function renderCrumbs(container, segments, { skipped = false, rootLabel = "Downloads" } = {}) {
  container.textContent = "";
  const all = [{ text: rootLabel, kind: "root" }, ...segments];
  all.forEach((seg, idx) => {
    if (idx > 0) {
      const sep = document.createElement("span");
      sep.className = "crumb-sep";
      sep.textContent = "/";
      container.appendChild(sep);
    }
    const chip = document.createElement("span");
    const kind = skipped && seg.kind !== "root" && seg.kind !== "file" ? "ignored" : seg.kind;
    chip.className = `crumb ${kind}`;
    if (seg.kind === "root") chip.appendChild(icon("folder", 13));
    chip.appendChild(document.createTextNode(seg.text));
    chip.title = seg.text;
    container.appendChild(chip);
  });
}

/** Re-enable transitions once the initial state has been painted (see .preload in ui.css). */
export function enableTransitionsAfterFirstPaint() {
  requestAnimationFrame(() => requestAnimationFrame(() => document.body.classList.remove("preload")));
}

/** Badge tone for a buildRelativeDestination() result. */
export function badgeTone(res) {
  if (res.badgeKind === "danger") return "danger";
  if (res.badgeKind === "warn") return "warn";
  if (res.rule?.action === "custom") return "violet";
  if (res.rule?.action === "allow") return "accent";
  return "ok";
}

/** Human-readable on/paused status used by the popup header and the options sidebar. */
export function describeStatus(settings, now = Date.now()) {
  if (settings.enabled) {
    return settings.allowlistOnly
      ? { title: "Auto-sort on", detail: "Sorting allowlisted sites only." }
      : { title: "Auto-sort on", detail: "Sorting every download." };
  }
  if (settings.pauseLabel === "restart") {
    return { title: "Paused", detail: "Resumes when Firefox restarts." };
  }
  if (settings.pauseUntil > now) {
    const mins = Math.max(1, Math.ceil((settings.pauseUntil - now) / 60000));
    const left = mins >= 60 ? `${Math.floor(mins / 60)}h ${mins % 60}m` : `${mins} min`;
    return { title: "Paused", detail: `Resumes in ${left}.` };
  }
  return { title: "Paused", detail: "Downloads stay in the Downloads root." };
}
