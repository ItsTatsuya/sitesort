# End-to-end tests

Browser tests that drive a real Firefox-based browser over **Marionette**. Each run uses a brand-new
profile with SiteSort installed as a temporary add-on, plus a local HTTP server that pretends to be
several websites (`site-a.test`, `cdn.test`, `allowed.test`, …). The browser maps those hostnames to
`127.0.0.1` through the `network.dns.localDomains` pref, so nothing touches the real network.

| File | What it covers |
| --- | --- |
| `test_downloads.py` | Sorting behaviour: referrers/CDNs, redirects, tiny cached PNGs, slow and concurrent downloads, the same URL twice, conflicts, pause/resume, min size, allowlist and rules, host formatting, private windows, a suspended background page, long/unicode/reserved names, and the "never lose a file" cases (POST forms, one-time links, refetch returning HTML, `blob:`/`data:` URLs). |
| `test_ui.py` | Options page (autosave, presets, template sync, rules, file types, import/reset, external changes while editing) and popup (site modes incl. wildcard safety, allowlist, pause, recent list). |
| `server.py` | The fake websites. |
| `browser.py` | Launches the browser, installs the add-on, and helpers for downloads, files and extension storage. |

## Running

```sh
python -m venv .venv
.venv/Scripts/pip install -r tests/e2e/requirements.txt   # .venv/bin/pip on macOS/Linux

.venv/Scripts/python tests/e2e/test_downloads.py
.venv/Scripts/python tests/e2e/test_ui.py
# only some tests:
.venv/Scripts/python tests/e2e/test_downloads.py basic_zip,post_download
```

The browser is found automatically (Firefox, Developer Edition, Nightly or Zen). To pick one, set
`SITESORT_BROWSER` to its executable. Each script exits non-zero if any check fails. Profiles and
download folders are written to `tests/e2e/.runs/` (git-ignored) so failures can be inspected.

Notes:

- Chrome-context access needs `MOZ_REMOTE_ALLOW_SYSTEM_ACCESS=1`; `browser.py` sets it for the
  browser it launches.
- The local server listens on port 8765 and Marionette on 2839.
- Not covered: the "Ask" conflict mode (native Save dialog) and "Pause until restart" (temporary
  add-ons are removed on restart).
