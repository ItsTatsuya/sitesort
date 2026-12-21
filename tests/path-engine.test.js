import test from "node:test";
import assert from "node:assert/strict";
import { cloneDefaults, normalizeSettings } from "../shared/defaults.js";
import {
  buildRelativeDestination,
  detectFileType,
  formatHost,
  isInternalUrl,
  matchPattern,
  sanitizeFilename,
  sanitizeSegment,
  syncTemplateWithDateAndType
} from "../shared/path-engine.js";

const SAMPLE_DATE = new Date(2026, 11, 5, 10, 30, 0); // Dec 5, 2026

test("default template saves directly under website/YYYY/MM/DD with no base folder", () => {
  const settings = cloneDefaults();
  const res = buildRelativeDestination({
    url: "https://www.arxiv.org/pdf/paper.pdf",
    filename: "paper.pdf",
    settings,
    date: SAMPLE_DATE
  });
  assert.equal(res.skip, false);
  assert.equal(res.relativePath, "arxiv.org/2026/12/05/paper.pdf");
});

test("base folder prepends cleanly when set and disappears when cleared", () => {
  const settings = cloneDefaults();
  settings.baseFolder = "Sorted";
  const withBase = buildRelativeDestination({
    url: "https://example.com/a.zip",
    filename: "a.zip",
    settings,
    date: SAMPLE_DATE
  });
  assert.equal(withBase.relativePath, "Sorted/example.com/2026/12/05/a.zip");

  settings.baseFolder = "";
  const withoutBase = buildRelativeDestination({
    url: "https://example.com/a.zip",
    filename: "a.zip",
    settings,
    date: SAMPLE_DATE
  });
  assert.equal(withoutBase.relativePath, "example.com/2026/12/05/a.zip");
});

test("clearing base folder does not leave any stray Media folder for youtube.com", () => {
  const settings = cloneDefaults();
  settings.baseFolder = "";
  const res = buildRelativeDestination({
    url: "https://www.youtube.com/watch?v=abc",
    filename: "clip.mp4",
    settings,
    date: SAMPLE_DATE
  });
  assert.equal(res.skip, false);
  assert.equal(res.relativePath, "youtube.com/2026/12/05/clip.mp4");
});

test("month formats and zero padding work as expected", () => {
  const settings = cloneDefaults();
  settings.zeroPad = false;
  settings.monthFmt = "num-short";
  settings.template = "{site}/{year}/{month}/{day}";
  const res = buildRelativeDestination({
    url: "https://docs.github.com/file.zip",
    filename: "file.zip",
    settings,
    date: SAMPLE_DATE
  });
  assert.equal(res.relativePath, "docs.github.com/2026/12-Dec/5/file.zip");

  settings.monthFmt = "full";
  settings.template = "{site}/{year}-{month}-{day}";
  assert.equal(
    buildRelativeDestination({
      url: "https://docs.github.com/file.zip",
      filename: "file.zip",
      settings,
      date: SAMPLE_DATE
    }).relativePath,
    "docs.github.com/2026-December-5/file.zip"
  );
});

test("host formatting respects stripWww, keepSub, multi-part TLDs, and dotStyle", () => {
  const settings = cloneDefaults();
  assert.equal(formatHost("www.news.bbc.co.uk", settings, false), "news.bbc.co.uk");
  assert.equal(formatHost("www.news.bbc.co.uk", settings, true), "bbc.co.uk");

  settings.dotStyle = "hyphen";
  assert.equal(formatHost("www.github.com", settings, false), "github-com");

  settings.dotStyle = "underscore";
  settings.keepSub = false;
  assert.equal(formatHost("docs.mozilla.org", settings, false), "mozilla_org");
});

test("prefers referrer host over CDN download URL", () => {
  const settings = cloneDefaults();
  const res = buildRelativeDestination({
    url: "https://objects.githubusercontent.com/asset/app.zip",
    referrer: "https://github.com/user/repo/releases",
    filename: "C:\\Users\\Alice\\Downloads\\app.zip",
    settings,
    date: SAMPLE_DATE
  });
  assert.equal(res.relativePath, "github.com/2026/12/05/app.zip");
});

test("per-site wildcard rules match and ignore localhost", () => {
  assert.equal(matchPattern("app.notion.so", "*.notion.so"), true);
  assert.equal(matchPattern("notion.so", "*.notion.so"), true);
  assert.equal(matchPattern("fake-notion.so", "*.notion.so"), false);

  const settings = cloneDefaults();
  const local = buildRelativeDestination({
    url: "http://localhost:3000/export.json",
    filename: "export.json",
    settings,
    date: SAMPLE_DATE
  });
  assert.equal(local.skip, true);
  assert.match(local.reason, /localhost/);

  settings.rules.unshift({
    id: 2,
    enabled: true,
    pattern: "*.github.com",
    action: "custom",
    template: "{site}/{type}/{year}"
  });
  const gh = buildRelativeDestination({
    url: "https://docs.github.com/release.zip",
    filename: "release.zip",
    settings,
    date: SAMPLE_DATE
  });
  assert.equal(gh.skip, false);
  assert.equal(gh.relativePath, "docs.github.com/Archives/2026/release.zip");
});

test("skips blob URLs, tiny files, private windows, and paused state", () => {
  const settings = cloneDefaults();
  assert.equal(
    buildRelativeDestination({ url: "blob:https://figma.com/123", filename: "img.png", settings, date: SAMPLE_DATE }).skip,
    true
  );

  settings.minKb = 10;
  assert.equal(
    buildRelativeDestination({ url: "https://example.com/tiny.png", filename: "tiny.png", sizeBytes: 2048, settings, date: SAMPLE_DATE }).skip,
    true
  );

  assert.equal(
    buildRelativeDestination({ url: "https://example.com/big.png", filename: "big.png", sizeBytes: 20480, settings, date: SAMPLE_DATE }).skip,
    false
  );

  assert.equal(
    buildRelativeDestination({ url: "https://example.com/priv.pdf", filename: "priv.pdf", incognito: true, settings, date: SAMPLE_DATE }).skip,
    true
  );

  settings.enabled = false;
  assert.equal(
    buildRelativeDestination({ url: "https://example.com/a.pdf", filename: "a.pdf", settings, date: SAMPLE_DATE }).skip,
    true
  );
});

test("sanitizes Windows-unsafe segments and reserved names", () => {
  assert.equal(sanitizeSegment("CON"), "_CON");
  assert.equal(sanitizeSegment("a:b*c?d."), "a_b_c_d");
  assert.equal(sanitizeSegment(".."), "folder");
  assert.equal(sanitizeFilename("C:\\tmp\\report:final?.pdf"), "report_final_.pdf");
});

test("detectFileType and template sync helpers work cleanly", () => {
  const settings = cloneDefaults();
  assert.equal(detectFileType("photo.WEBP", settings.types).category, "Images");
  assert.equal(detectFileType("archive.unknown", settings.types).category, "Other");
  assert.equal(syncTemplateWithDateAndType("{site}/{year}/{month}", "single", true), "{site}/{type}/{year}-{month}-{day}");
  assert.equal(syncTemplateWithDateAndType("{site}/{type}/{year}/{month}/{day}", "none", false), "{site}");
});

test("allowlist mode skips sites without a rule and sorts allowed ones with the default template", () => {
  const settings = cloneDefaults();
  settings.allowlistOnly = true;
  settings.rules = [
    { id: 1, enabled: true, pattern: "discord.com", action: "allow", template: "" },
    { id: 2, enabled: true, pattern: "*.reddit.com", action: "custom", template: "{site}/{type}" }
  ];

  const blocked = buildRelativeDestination({
    url: "https://example.com/pic.png",
    filename: "pic.png",
    settings,
    date: SAMPLE_DATE
  });
  assert.equal(blocked.skip, true);
  assert.equal(blocked.reason, "Not on allowlist");

  const allowed = buildRelativeDestination({
    url: "https://cdn.discordapp.com/attachments/pic.png",
    referrer: "https://discord.com/channels/1",
    filename: "pic.png",
    settings,
    date: SAMPLE_DATE
  });
  assert.equal(allowed.skip, false);
  assert.equal(allowed.relativePath, "discord.com/2026/12/05/pic.png");

  const custom = buildRelativeDestination({
    url: "https://i.reddit.com/pic.png",
    filename: "pic.png",
    settings,
    date: SAMPLE_DATE
  });
  assert.equal(custom.relativePath, "i.reddit.com/Images/pic.png");
});

test("allow rules act like default when allowlist mode is off, and survive normalization", () => {
  const settings = normalizeSettings({
    rules: [{ id: 1, enabled: true, pattern: "discord.com", action: "allow", template: "junk" }]
  });
  assert.equal(settings.allowlistOnly, false);
  assert.equal(settings.rules[0].action, "allow");
  assert.equal(settings.rules[0].template, "");

  const res = buildRelativeDestination({
    url: "https://example.com/pic.png",
    filename: "pic.png",
    settings,
    date: SAMPLE_DATE
  });
  assert.equal(res.skip, false);
  assert.equal(res.relativePath, "example.com/2026/12/05/pic.png");
});

test("very long filenames are truncated but keep their extension", () => {
  const long = "a".repeat(400) + ".png";
  const clean = sanitizeFilename(long);
  assert.ok(clean.length <= 180);
  assert.ok(clean.endsWith(".png"));
});

test("SiteSort's own exported blob downloads are treated as internal", () => {
  assert.equal(isInternalUrl("blob:moz-extension://1234/abcd"), true);
  assert.equal(isInternalUrl("blob:https://figma.com/8f12"), false);
});

test("normalization repairs duplicate and missing rule ids", () => {
  const s = normalizeSettings({
    rules: [
      { id: 3, pattern: "a.com", action: "ignore" },
      { id: 3, pattern: "b.com", action: "allow" },
      { pattern: "c.com", action: "custom", template: "{site}" }
    ]
  });
  const ids = s.rules.map(r => r.id);
  assert.equal(new Set(ids).size, 3);
  assert.equal(s.rules[0].id, 3);
});
