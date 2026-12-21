# Contributing to SiteSort

Thanks for helping out! This page covers building, testing and releasing the extension. For what
SiteSort does, see the [README](README.md).

## Project layout

| Path | |
| --- | --- |
| `manifest.json` | Manifest V3, Firefox/Zen (`browser_specific_settings.gecko`) |
| `background.js` | Event page: watches downloads and re-saves them into the sorted folder |
| `shared/path-engine.js` | Pure functions that turn a download + settings into a destination path |
| `shared/defaults.js` | Default settings, normalisation, storage helpers |
| `shared/ui.css`, `shared/ui-helpers.js` | Design tokens, components and DOM helpers shared by the popup and options page |
| `popup/`, `options/` | Toolbar popup and settings page |
| `tests/path-engine.test.js` | Node unit tests for the path engine |
| `tests/e2e/` | Marionette end-to-end tests ([README](tests/e2e/README.md)) |
| `scripts/package.py` | Builds the `.xpi`/`.zip` into `dist/` |

## Running it locally

1. Open `about:debugging#/runtime/this-firefox` in Firefox or Zen.
2. Click **Load Temporary Add-on…** and pick `manifest.json` in this folder.
3. After editing files, press **Reload** on the same page. Temporary add-ons are removed when the
   browser restarts.

## Tests

```sh
# Path engine unit tests (Node 18+)
node --test tests/path-engine.test.js

# Browser end-to-end tests over Marionette (Python 3.10+)
python -m venv .venv
.venv/Scripts/pip install -r tests/e2e/requirements.txt   # .venv/bin/pip on macOS/Linux
.venv/Scripts/python tests/e2e/test_downloads.py
.venv/Scripts/python tests/e2e/test_ui.py
```

The e2e suites launch a fresh browser profile and a local fake-website server; see
[tests/e2e/README.md](tests/e2e/README.md) for details and options.

Mozilla's linter runs the same checks as AMO:

```sh
npx web-ext lint --source-dir . --ignore-files "tests/**" "mockup/**" "scripts/**" "docs/**" "dist/**" ".github/**" "*.md" "LICENSE"
```

## How sorting works

Firefox doesn't support `downloads.onDeterminingFilename`, so SiteSort can't simply rename a download
before it starts. Instead `background.js`:

1. Sees the new download in `downloads.onCreated` and computes its destination with
   `buildRelativeDestination()`.
2. Starts a copy of the same URL into that folder with `downloads.download()`.
3. Waits until the copy has actually started and the server is sending the same content type, then
   cancels the original (or deletes it, if it already finished).
4. If the copy fails — POST forms, one-time or expiring links, a login page instead of the file — the
   copy is discarded and the original stays in the Downloads root, untouched.

`blob:` and `data:` downloads are never touched: Firefox refuses `downloads.download()` for them.
SiteSort recognises its own copies by `byExtensionId`, never by URL.

## Releasing

Releases are built and published by [`.github/workflows/release.yml`](.github/workflows/release.yml)
when a `v*` tag is pushed.

1. Bump `"version"` in `manifest.json` (the workflow fails if the tag doesn't match it).
2. Merge to `main`, then tag and push: `git tag -a v1.2.0 -m "SiteSort v1.2.0" && git push origin v1.2.0`.
3. The workflow runs the unit tests, packages the add-on, signs it with Mozilla AMO as an **unlisted**
   add-on and publishes a GitHub release with:
   - `sitesort.xpi` — fixed name, used by the README's install button
   - `sitesort-<version>.xpi` and `sitesort-<version>.zip`

Signing needs the `AMO_JWT_ISSUER` (JWT issuer) and `AMO_JWT_SECRET` (JWT secret) repository secrets,
from [addons.mozilla.org → API keys](https://addons.mozilla.org/en-US/developers/addon/api/key/).
Without them the release still goes out, but with an unsigned `.xpi` and a warning on the run.
AMO signs each version number only once, so always bump the version before tagging.
