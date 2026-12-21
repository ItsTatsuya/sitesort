"""Launch a fresh-profile Zen/Firefox under Marionette with SiteSort installed temporarily."""
import json
import os
import shutil
import subprocess
import time
from pathlib import Path

from marionette_driver.addons import Addons
from marionette_driver.marionette import Marionette

HERE = Path(__file__).resolve().parent
EXT_DIR = HERE.parent.parent          # repository root = the unpacked extension
RUNS_DIR = HERE / ".runs"             # throwaway profiles + download folders (git-ignored)

# Any Gecko browser with Marionette works. Override with SITESORT_BROWSER=/path/to/firefox.
CANDIDATE_BINARIES = [
    r"C:\Program Files\Mozilla Firefox\firefox.exe",
    r"C:\Program Files\Firefox Developer Edition\firefox.exe",
    r"C:\Program Files\Firefox Nightly\firefox.exe",
    r"C:\Program Files\Zen Browser\zen.exe",
    "/Applications/Firefox.app/Contents/MacOS/firefox",
    "/usr/bin/firefox",
    "/usr/local/bin/firefox",
]


def find_binary():
    env = os.environ.get("SITESORT_BROWSER")
    if env:
        return env
    for path in CANDIDATE_BINARIES:
        if Path(path).exists():
            return path
    found = shutil.which("firefox")
    if found:
        return found
    raise SystemExit("No Firefox-based browser found; set SITESORT_BROWSER to its executable.")
MARIONETTE_PORT = 2839
EXT_ID = "sitesort@itstatsuya.github.io"
HOSTS = ["site-a.test", "site-b.test", "cdn.test", "allowed.test", "other.test", "www.site-a.test", "docs.site-a.test"]


def write_prefs(profile: Path, download_dir: Path):
    prefs = {
        "marionette.port": MARIONETTE_PORT,
        "browser.download.folderList": 2,
        "browser.download.dir": str(download_dir),
        "browser.download.useDownloadDir": True,
        "browser.download.always_ask_before_handling_new_types": False,
        "browser.download.alwaysOpenPanel": False,
        "browser.download.panel.shown": True,
        "browser.download.start_downloads_in_tmp_dir": False,
        "browser.download.open_pdf_attachments_inline": False,
        "browser.download.manager.addToRecentDocs": False,
        "browser.safebrowsing.downloads.enabled": False,
        "browser.safebrowsing.malware.enabled": False,
        "browser.safebrowsing.phishing.enabled": False,
        "pdfjs.disabled": True,
        "network.dns.localDomains": ",".join(HOSTS),
        "network.proxy.type": 0,
        "network.http.speculative-parallel-limit": 0,
        "browser.shell.checkDefaultBrowser": False,
        "browser.startup.homepage_override.mstone": "ignore",
        "browser.startup.page": 0,
        "browser.aboutwelcome.enabled": False,
        "datareporting.policy.dataSubmissionEnabled": False,
        "toolkit.telemetry.reportingpolicy.firstRun": False,
        "app.update.disabledForTesting": True,
        "extensions.autoDisableScopes": 0,
        "extensions.openPopupWithoutUserGesture.enabled": True,
        "dom.disable_open_during_load": False,
        "zen.welcome-screen.seen": True,
        "browser.tabs.warnOnClose": False,
        "browser.warnOnQuit": False,
    }
    lines = [f'user_pref({json.dumps(k)}, {json.dumps(v)});' for k, v in prefs.items()]
    (profile / "user.js").write_text("\n".join(lines) + "\n", encoding="utf-8")


class Browser:
    def __init__(self, ext_dir: Path, work_dir: Path):
        self.ext_dir = Path(ext_dir).resolve()
        self.work = Path(work_dir) / time.strftime("run-%H%M%S")
        self.profile = self.work / "profile"
        self.dl_dir = self.work / "Downloads"
        self.proc = None
        self.m = None
        self.uuid = None
        self.ext_handle = None
        self.content_handle = None

    # ---------- lifecycle ----------
    def start(self):
        for d in (self.profile, self.dl_dir):
            if d.exists():
                shutil.rmtree(d, ignore_errors=True)
            d.mkdir(parents=True)
        write_prefs(self.profile, self.dl_dir)
        self.proc = subprocess.Popen(
            [find_binary(), "-profile", str(self.profile), "-marionette", "-no-remote", "-new-instance"],
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            env={**os.environ, "MOZ_REMOTE_ALLOW_SYSTEM_ACCESS": "1"},
        )
        self.m = Marionette(host="127.0.0.1", port=MARIONETTE_PORT, startup_timeout=60)
        self.m.start_session()
        self.m.timeout.script = 60
        self.m.timeout.page_load = 30
        addon_id = Addons(self.m).install(str(self.ext_dir), temp=True)
        assert addon_id == EXT_ID, addon_id
        self.uuid = self._ext_uuid()
        # Zen keeps the startup tab out of the extension tabs API, so browse in a regular tab.
        self.content_handle = self.open_tab("about:blank")
        self.ext_handle = self.open_tab(self.ext_url("options/options.html"))
        self.m.switch_to_window(self.content_handle)
        return self

    def extension_errors(self):
        """Errors/warnings the extension logged to the browser console (background, popup, options)."""
        return self.chrome("""
            const uuid = arguments[0];
            return Services.console.getMessageArray().filter(m => {
              const text = String(m.message || m.errorMessage || "");
              const src = String(m.sourceName || "");
              const isErr = m instanceof Ci.nsIScriptError ? !(m.flags & Ci.nsIScriptError.infoFlag) : /SiteSort/.test(text);
              return isErr && (src.includes(uuid) || text.includes(uuid) || text.includes("[SiteSort]"));
            }).map(m => (m.sourceName ? m.sourceName.split("/").slice(-2).join("/") + ":" + m.lineNumber + " " : "") + (m.errorMessage || m.message))
            .concat(Cc["@mozilla.org/consoleAPI-storage;1"].getService(Ci.nsIConsoleAPIStorage).getEvents()
              .filter(e => (e.level === "error" || e.level === "warn") && String(e.filename || "").includes(uuid))
              .map(e => `console.${e.level} ${String(e.filename).split("/").slice(-2).join("/")}:${e.lineNumber} ` +
                   (e.arguments || []).map(a => { try { return String(a); } catch (_) { return "?"; } }).join(" ")));
        """, [self.uuid])

    def stop(self):
        try:
            if self.m:
                self.m.delete_session()
        except Exception:
            pass
        if self.proc and self.proc.poll() is None:
            self.proc.kill()
            self.proc.wait(10)

    def _ext_uuid(self):
        with self.m.using_context("chrome"):
            raw = self.m.execute_script(
                "return Services.prefs.getStringPref('extensions.webextensions.uuids', '{}');")
        return json.loads(raw)[EXT_ID]

    def ext_url(self, path):
        return f"moz-extension://{self.uuid}/{path}"

    def open_tab(self, url):
        before = set(self.m.window_handles)
        with self.m.using_context("chrome"):
            self.m.execute_script(
                "gBrowser.selectedTab = gBrowser.addTab(arguments[0], "
                "{triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal()});",
                script_args=[url])
        for _ in range(100):
            new = set(self.m.window_handles) - before
            if new:
                h = new.pop()
                self.m.switch_to_window(h)
                self.wait_ready()
                return h
            time.sleep(0.1)
        raise RuntimeError("tab did not open")

    def wait_ready(self, timeout=15):
        end = time.time() + timeout
        while time.time() < end:
            try:
                if self.m.execute_script("return document.readyState") == "complete":
                    return
            except Exception:
                pass
            time.sleep(0.1)

    # ---------- chrome helpers ----------
    def chrome(self, script, args=None):
        with self.m.using_context("chrome"):
            return self.m.execute_script(script, script_args=args or [], sandbox=None)

    def downloads(self):
        return self.chrome("""
            const { Downloads } = ChromeUtils.importESModule("resource://gre/modules/Downloads.sys.mjs");
            return (async () => {
              const list = await Downloads.getList(Downloads.ALL);
              const all = await list.getAll();
              return all.map(d => ({
                url: d.source.url, referrer: d.source.referrerInfo ? d.source.referrerInfo.originalReferrer?.spec : null,
                target: d.target.path, succeeded: d.succeeded, canceled: d.canceled,
                stopped: d.stopped, error: d.error ? String(d.error.message || d.error) : null,
                exists: d.target.exists
              }));
            })();
        """)

    def clear_downloads(self):
        self.chrome("""
            const { Downloads } = ChromeUtils.importESModule("resource://gre/modules/Downloads.sys.mjs");
            return (async () => {
              const list = await Downloads.getList(Downloads.ALL);
              for (const d of await list.getAll()) {
                try { if (!d.stopped) await d.finalize(true); } catch (e) {}
                await list.remove(d);
              }
              return true;
            })();
        """)
        for p in list(self.dl_dir.iterdir()):
            if p.is_dir():
                shutil.rmtree(p, ignore_errors=True)
            else:
                try:
                    p.unlink()
                except OSError:
                    pass

    def files(self):
        out = []
        for root, _, names in os.walk(self.dl_dir):
            for n in names:
                rel = Path(root, n).relative_to(self.dl_dir).as_posix()
                out.append(rel)
        return sorted(out)

    def wait_downloads_settled(self, expect_min=1, timeout=20, quiet=1.5):
        """Wait until every download is stopped and nothing changed for `quiet` seconds."""
        end = time.time() + timeout
        last_sig, stable_since = None, time.time()
        while time.time() < end:
            ds = self.downloads()
            files = self.files()
            sig = json.dumps([ds, files], sort_keys=True)
            busy = any(not d["stopped"] for d in ds) or any(f.endswith(".part") for f in files)
            if sig != last_sig:
                last_sig, stable_since = sig, time.time()
            elif not busy and len(ds) >= expect_min and time.time() - stable_since >= quiet:
                return ds
            time.sleep(0.25)
        return self.downloads()

    # ---------- extension page helpers ----------
    def ext(self, body, args=None):
        """Run async JS in the options-page tab with `browser` (the WebExtension API) in scope."""
        cur = self.m.current_window_handle
        self.m.switch_to_window(self.ext_handle)
        try:
            return self.m.execute_script(
                "const browser = window.wrappedJSObject.browser;"
                "const __args = arguments;"
                "return (async () => { " + body + " })().then(v => v === undefined ? null : JSON.parse(window.wrappedJSObject.JSON.stringify(v)));",
                script_args=args or [], sandbox="ext", new_sandbox=False)
        finally:
            self.m.switch_to_window(cur)

    def get_settings(self):
        return self.ext("const d = await browser.storage.local.get('sitesort_settings_v1'); return d.sitesort_settings_v1;")

    def set_settings(self, patch):
        return self.ext("""
            const d = await browser.storage.local.get('sitesort_settings_v1');
            const next = Object.assign({}, d.sitesort_settings_v1 || {}, __args[0]);
            await browser.storage.local.set({ sitesort_settings_v1: next });
            return next;
        """, [patch])

    def reset_settings(self):
        self.ext("await browser.storage.local.remove(['sitesort_settings_v1','sitesort_recent_v1']); return true;")

    def recent(self):
        return self.ext("const d = await browser.storage.local.get('sitesort_recent_v1'); return d.sitesort_recent_v1 || [];")

    # ---------- content helpers ----------
    def goto(self, url):
        self.m.switch_to_window(self.content_handle)
        self.m.navigate(url)

    def click_link(self, href, download_attr=None, page="http://site-a.test:8765/page"):
        """Open `page`, then click an injected link to `href` (so referrer = page)."""
        self.goto(page)
        self.m.execute_script("""
            const a = document.createElement('a');
            a.href = arguments[0];
            if (arguments[1] !== null) a.setAttribute('download', arguments[1]);
            a.textContent = 'dl';
            document.body.appendChild(a);
            a.click();
        """, script_args=[href, download_attr])

    def run_in_page(self, script, args=None, page="http://site-a.test:8765/page"):
        self.goto(page)
        return self.m.execute_script(script, script_args=args or [])
