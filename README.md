# SiteSort

A minimalist Manifest V3 Firefox & Zen Browser extension that automatically organizes downloads into folders by website, date (year/month/day), and optional file type.

<p>
  <a href="https://github.com/ItsTatsuya/sitesort/releases/latest/download/sitesort.xpi">
    <img src="https://img.shields.io/badge/Install_for_Firefox_%2F_Zen-.xpi-0060df?style=for-the-badge&logo=firefox-browser&logoColor=white" alt="Install SiteSort (.xpi)" />
  </a>
  <a href="https://github.com/ItsTatsuya/sitesort/releases/latest">
    <img src="https://img.shields.io/github/v/release/ItsTatsuya/sitesort?style=for-the-badge&label=Latest%20Release&color=2b2a33" alt="Latest Release" />
  </a>
</p>

## Install

> **Note on Mozilla signing:** The `.xpi` attached to the release is currently **unsigned**. Regular release builds of Firefox/Zen require add-ons to be signed by Mozilla (AMO) for permanent one-click installation.

- **Firefox Developer Edition / Nightly / ESR / Zen (unsigned add-ons allowed):**
  1. Open `about:config` and set `xpinstall.signatures.required` to `false` (not available on standard Firefox release).
  2. Click the **Install for Firefox / Zen (`.xpi`)** button above (or download the `.xpi` and drag it into `about:addons`).
- **Standard Firefox / Zen (no config changes, temporary session):**
  1. Download and unzip `sitesort-<version>.zip` from the [latest release](https://github.com/ItsTatsuya/sitesort/releases/latest).
  2. Open `about:debugging#/runtime/this-firefox`.
  3. Click **Load Temporary Add-on…** and select `manifest.json`.

*(For maintainers: add your AMO API credentials as the `AMO_JWT_ISSUER` (JWT issuer) and `AMO_JWT_SECRET` (JWT secret) repository secrets — get them at [addons.mozilla.org/developers/addon/api/key](https://addons.mozilla.org/en-US/developers/addon/api/key/). [release.yml](.github/workflows/release.yml) then signs the `.xpi` as an unlisted add-on whenever a `v*` tag is pushed, and the release ships the signed build. Each version can only be signed once, so bump `manifest.json` before tagging.)*

## Features
- **Website & date folder templates** — Default `{site}/{year}/{month}/{day}` directly under `Downloads/`, with live breadcrumb preview and clickable tokens (`{site}`, `{domain}`, `{year}`, `{month}`, `{month_name}`, `{day}`, `{type}`, `{ext}`).
- **Optional base folder** — Leave blank to save directly under `Downloads/`, or add a prefix like `Sorted`.
- **Website formatting** — Strip `www.`, keep or collapse subdomains, lowercase names, dot replacement (`.`, `-`, `_`), fallback folder for unknown sources.
- **Date formatting** — Nested (`YYYY/MM/DD`), single folder (`YYYY-MM-DD`), year/month (`YYYY/MM`), or none; numeric/short/full month labels; optional day zero-padding.
- **Per-site rules** — Wildcard patterns (e.g., `*.notion.so`) for custom folder templates or ignoring specific sites (`localhost` is ignored by default).
- **Allowlist only mode** — Sort only sites you explicitly allow (Allow or Custom rules); every other download stays in the Downloads root.
- **File type categories** — Customizable extension groups (`Images`, `Documents`, `Archives`, `Video`, `Audio`, `Code & Installers`) with a live filename matcher.
- **Toolbar popup** — Master toggle, quick pause (`15 min`, `1 hour`, `Restart`), instant override for the active site, and recent downloads list with folder shortcuts.
- **Conflict & safety controls** — Rename `(1)`, overwrite, or Ask (`Save As`), minimum size filter (`KB`), optional Private Browsing support, desktop notifications, and JSON import/export.

## Screenshots

| General Settings | Site Rules |
| --- | --- |
| ![General Settings](docs/screenshots/options-general.png) | ![Site Rules](docs/screenshots/options-rules.png) |

| File Types | Toolbar Popup |
| --- | --- |
| ![File Types](docs/screenshots/options-types.png) | ![Toolbar Popup](docs/screenshots/popup-with-recent.png) |

## Development

```powershell
# Run path & rule engine unit tests
node --test tests/path-engine.test.js

# Browser end-to-end tests over Marionette (see tests/e2e/README.md)
python tests/e2e/test_downloads.py
python tests/e2e/test_ui.py

# Build dist/sitesort-<version>.xpi and .zip
python scripts/package.py
```

## Firefox notes
- WebExtensions can only save relative subfolders inside Firefox's configured **Downloads** folder.
- Because Firefox does not support `downloads.onDeterminingFilename`, SiteSort intercepts `downloads.onCreated` and re-downloads the file into the target subfolder via `downloads.download()`. The original is only cancelled (or deleted, if it already finished) once the sorted copy has started successfully with the same content type, so links that can't be fetched twice (form POSTs, one-time or expiring URLs) are left untouched in the Downloads root instead of being lost.
- Page-generated `blob:` and `data:` downloads are always left in the Downloads root: Firefox does not allow extensions to re-download them.
- To sort downloads in Private Browsing windows, enable **Run in Private Windows** in `about:addons` → SiteSort and check the matching option in Settings.

## License
[MIT](LICENSE)
