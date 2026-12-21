"""End-to-end download edge cases for SiteSort, driven over Marionette on a fresh profile."""
import json
import sys
import time
import traceback
import urllib.request

sys.path.insert(0, str(__import__("pathlib").Path(__file__).resolve().parent))
from server import serve  # noqa: E402
from browser import EXT_DIR, RUNS_DIR, Browser  # noqa: E402

# Usage: python <this file> [comma,separated,test,names]
ONLY = set(sys.argv[1].split(",")) if len(sys.argv) > 1 and sys.argv[1] else None

A = "http://site-a.test:8765"
CDN = "http://cdn.test:8765"
D = time.strftime("%Y/%m/%d")

results = []
DEFAULTS = None


def hits():
    return json.loads(urllib.request.urlopen("http://127.0.0.1:8765/hits").read())


def check(name, cond, detail=""):
    results.append((name, bool(cond), detail))
    print(("PASS " if cond else "FAIL ") + name + ("" if cond else f"  -- {detail}"), flush=True)


def fresh(b, **patch):
    """Clean downloads + files and restore default settings (plus overrides)."""
    b.clear_downloads()
    s = json.loads(json.dumps(DEFAULTS))
    s.update(patch)
    b.set_settings(s)
    b.ext("await browser.storage.local.set({ sitesort_recent_v1: [] }); return true;")
    time.sleep(0.3)  # let background's storage.onChanged refresh its settings cache


def blob_download(b, name, data="hello-blob", mime="image/png"):
    b.run_in_page("""
        const blob = new Blob([arguments[1]], { type: arguments[2] });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = arguments[0];
        document.body.appendChild(a);
        a.click();
    """, [name, data, mime])


TESTS = []


def test(fn):
    TESTS.append(fn)
    return fn


@test
def basic_zip(b):
    fresh(b)
    b.click_link(f"{A}/file/hello.zip?size=50000")
    ds = b.wait_downloads_settled()
    check("basic: sorted into site/date", b.files() == [f"site-a.test/{D}/hello.zip"], b.files())
    check("basic: original entry erased from list", len(ds) == 1, ds)
    rec = b.recent()
    check("basic: recent entry recorded", len(rec) == 1 and rec[0]["folder"] == f"site-a.test/{D}", rec)


@test
def tiny_png_twice(b):
    fresh(b)
    b.click_link(f"{A}/png/tiny.png")
    b.wait_downloads_settled()
    check("png: tiny instant png sorted, no root copy", b.files() == [f"site-a.test/{D}/tiny.png"], b.files())
    b.click_link(f"{A}/png/tiny.png")
    ds = b.wait_downloads_settled(expect_min=2)
    files = b.files()
    check("png: second (cached) copy uniquified in sorted folder, nothing in root",
          len(files) == 2 and all(f.startswith(f"site-a.test/{D}/") for f in files), files)
    check("png: download list has no stale/broken entries", all(d["succeeded"] for d in ds), ds)


@test
def download_attribute(b):
    fresh(b)
    b.click_link(f"{A}/file/doc.pdf?cd=0&type=application/pdf", download_attr="doc.pdf")
    b.wait_downloads_settled()
    check("download attr: sorted", b.files() == [f"site-a.test/{D}/doc.pdf"], b.files())


@test
def cdn_uses_referrer(b):
    fresh(b)
    b.click_link(f"{CDN}/file/asset.zip")
    b.wait_downloads_settled()
    check("cdn: filed under referring site", b.files() == [f"site-a.test/{D}/asset.zip"], b.files())


@test
def no_referrer_direct(b):
    fresh(b)
    b.goto("about:blank")
    b.m.execute_script("window.location.href = arguments[0];", script_args=[f"{CDN}/file/direct.zip"])
    b.wait_downloads_settled()
    check("direct: filed under download host", b.files() == [f"cdn.test/{D}/direct.zip"], b.files())


@test
def localhost_ignored(b):
    fresh(b)
    b.click_link("http://localhost:8765/file/local.json?type=application/json", page="http://localhost:8765/page")
    b.wait_downloads_settled()
    check("localhost: default ignore rule leaves file in root", b.files() == ["local.json"], b.files())


@test
def ip_host(b):
    fresh(b)
    b.click_link("http://127.0.0.1:8765/file/ip.bin", page="http://127.0.0.1:8765/page")
    b.wait_downloads_settled()
    check("ip: IPv4 host folder", b.files() == [f"127.0.0.1/{D}/ip.bin"], b.files())


@test
def redirect(b):
    fresh(b)
    b.click_link(f"{A}/redirect?to={CDN}/file/redirected.zip")
    b.wait_downloads_settled()
    check("redirect: sorted under referrer", b.files() == [f"site-a.test/{D}/redirected.zip"], b.files())


@test
def http_404(b):
    fresh(b)
    b.click_link(f"{A}/notfound", download_attr="missing.bin")
    time.sleep(3)
    files = b.files()
    check("404: nothing weird created", all(not f.endswith(".part") for f in files), files)


@test
def unicode_name(b):
    fresh(b)
    name = "résumé 日本.pdf"
    b.click_link(f"{A}/file/u.pdf?fname={urllib.request.quote(name)}&type=application/pdf")
    b.wait_downloads_settled()
    check("unicode: name preserved", b.files() == [f"site-a.test/{D}/{name}"], b.files())


@test
def reserved_name(b):
    fresh(b)
    b.click_link(f"{A}/file/x.txt?fname=CON.txt&type=text/plain")
    b.wait_downloads_settled()
    files = b.files()
    # Firefox itself renames reserved device names (CON -> Untitled) before we ever see the file.
    check("reserved: CON.txt saved safely in sorted folder",
          len(files) == 1 and files[0].startswith(f"site-a.test/{D}/") and files[0].endswith(".txt"), files)


@test
def long_name(b):
    fresh(b)
    name = ("verylongname-" * 25) + ".zip"
    b.click_link(f"{A}/file/l.zip?fname={name}")
    b.wait_downloads_settled()
    files = b.files()
    check("long name: saved in sorted folder with .zip kept",
          len(files) == 1 and files[0].startswith(f"site-a.test/{D}/") and files[0].endswith(".zip"), files)


@test
def slow_download(b):
    fresh(b)
    b.click_link(f"{A}/slow/big.iso?size=600000&secs=3")
    ds = b.wait_downloads_settled(timeout=30)
    check("slow: sorted, no leftovers", b.files() == [f"site-a.test/{D}/big.iso"], b.files())
    check("slow: single successful entry", len(ds) == 1 and ds[0]["succeeded"], ds)


@test
def concurrent(b):
    fresh(b)
    b.goto(f"{A}/page")
    b.m.execute_script("""
        for (const n of ['c1.zip','c2.zip','c3.zip','c4.zip']) {
          const a = document.createElement('a'); a.href = '/file/' + n + '?cd=0'; a.download = n; document.body.appendChild(a); a.click();
        }
    """)
    b.wait_downloads_settled(expect_min=4)
    files = b.files()
    check("concurrent: all four sorted", files == [f"site-a.test/{D}/c{i}.zip" for i in range(1, 5)], files)
    rec = b.recent()
    check("concurrent: recent list kept all four", len(rec) == 4, [r["filename"] for r in rec])


@test
def conflict_uniquify_and_overwrite(b):
    fresh(b)
    for _ in range(2):
        b.click_link(f"{A}/file/same.zip")
        b.wait_downloads_settled()
    files = b.files()
    check("uniquify: two files in sorted folder", len(files) == 2 and all(f.startswith(f"site-a.test/{D}/same") for f in files), files)
    fresh(b, conflict="overwrite")
    for _ in range(2):
        b.click_link(f"{A}/file/same.zip")
        b.wait_downloads_settled()
    check("overwrite: single file", b.files() == [f"site-a.test/{D}/same.zip"], b.files())


@test
def paused(b):
    fresh(b, enabled=False, pauseLabel="manual")
    b.click_link(f"{A}/file/p.zip")
    b.wait_downloads_settled()
    check("paused: left in root", b.files() == ["p.zip"], b.files())


@test
def pause_expired(b):
    fresh(b, enabled=False, pauseLabel="15m", pauseUntil=int(time.time() * 1000) - 1000)
    b.click_link(f"{A}/file/resumed.zip")
    b.wait_downloads_settled()
    check("expired pause: auto-resumes and sorts", b.files() == [f"site-a.test/{D}/resumed.zip"], b.files())
    s = b.get_settings()
    check("expired pause: stored as enabled", s["enabled"] is True and s["pauseUntil"] == 0, s)


@test
def pause_message(b):
    fresh(b)
    res = b.ext("return await browser.runtime.sendMessage({ type: 'sitesort:pause', label: '15m', durationMs: 900000 });")
    check("pause msg: returns settings", res and res.get("ok") and res["settings"]["enabled"] is False, res)
    alarms = b.ext("return await browser.alarms.getAll();")
    check("pause msg: resume alarm scheduled", any(a["name"] == "sitesort_resume_pause" for a in alarms), alarms)
    res = b.ext("return await browser.runtime.sendMessage({ type: 'sitesort:resume' });")
    alarms = b.ext("return await browser.alarms.getAll();")
    check("resume msg: enabled + alarm cleared", res["settings"]["enabled"] is True and not alarms, (res, alarms))


@test
def min_size(b):
    fresh(b, minKb=10)
    b.click_link(f"{A}/file/small.bin?size=2000")
    b.wait_downloads_settled()
    b.click_link(f"{A}/file/large.bin?size=50000")
    b.wait_downloads_settled(expect_min=2)
    check("minKb: small left in root, large sorted",
          b.files() == sorted(["small.bin", f"site-a.test/{D}/large.bin"]), b.files())


@test
def allowlist(b):
    rules = [
        {"id": 1, "enabled": True, "pattern": "allowed.test", "action": "allow", "template": ""},
        {"id": 2, "enabled": True, "pattern": "site-b.test", "action": "custom", "template": "{site}/{type}"},
    ]
    fresh(b, allowlistOnly=True, rules=rules)
    b.click_link(f"{A}/file/notallowed.zip")
    b.wait_downloads_settled()
    b.click_link("http://allowed.test:8765/file/ok.zip", page="http://allowed.test:8765/page")
    b.wait_downloads_settled(expect_min=2)
    b.click_link("http://site-b.test:8765/file/pic.png?type=image/png", page="http://site-b.test:8765/page")
    b.wait_downloads_settled(expect_min=3)
    check("allowlist: only allowed/custom sites sorted",
          b.files() == sorted(["notallowed.zip", f"allowed.test/{D}/ok.zip", "site-b.test/Images/pic.png"]), b.files())


@test
def base_folder_and_type(b):
    fresh(b, baseFolder="Sorted", template="{site}/{type}/{year}", useType=True)
    b.click_link(f"{A}/file/song.mp3?type=audio/mpeg")
    b.wait_downloads_settled()
    check("base+type: Sorted/site/Audio/year", b.files() == [f"Sorted/site-a.test/Audio/{D[:4]}/song.mp3"], b.files())


@test
def blob_skipped(b):
    fresh(b)
    blob_download(b, "canvas.png")
    b.wait_downloads_settled()
    check("blob (skip on): left in root", b.files() == ["canvas.png"], b.files())


@test
def blob_not_skipped(b):
    fresh(b, skipBlob=False)
    blob_download(b, "canvas2.png", "BLOBDATA")
    b.wait_downloads_settled()
    files = b.files()
    check("blob (skip off): file never lost", len(files) == 1, files)
    if files:
        content = (b.dl_dir / files[0]).read_bytes()
        check("blob (skip off): content intact", content == b"BLOBDATA", content[:40])
    check("blob: left in Downloads root (can't be re-downloaded)", files == ["canvas2.png"], files)


@test
def data_url(b):
    fresh(b, skipBlob=False)
    b.click_link("data:text/plain;base64,SGVsbG8gZGF0YQ==", download_attr="data.txt")
    b.wait_downloads_settled()
    files = b.files()
    check("data url: file never lost", len(files) == 1, files)
    if files:
        check("data url: content intact", (b.dl_dir / files[0]).read_bytes() == b"Hello data", files)


@test
def post_download(b):
    fresh(b)
    b.run_in_page("""
        const f = document.createElement('form');
        f.method = 'POST'; f.action = '/post-download';
        const i = document.createElement('input'); i.name = 'q'; i.value = '1'; f.appendChild(i);
        document.body.appendChild(f); f.submit();
    """)
    b.wait_downloads_settled()
    files = b.files()
    check("POST: file never lost", len(files) == 1, files)
    if files:
        content = (b.dl_dir / files[0]).read_bytes()
        check("POST: content is the POST response (not a GET re-fetch)", content == b"POSTED-CONTENT", content[:60])


@test
def one_time_link(b):
    fresh(b)
    b.click_link(f"{A}/once?k={time.time()}&name=once.zip")
    b.wait_downloads_settled()
    files = b.files()
    check("one-time link: file never lost", len(files) == 1, (files, b.downloads()))
    if files:
        check("one-time link: content intact", (b.dl_dir / files[0]).read_bytes()[:4] == b"once", files)


@test
def export_settings_untouched(b):
    fresh(b, skipBlob=False)
    b.m.switch_to_window(b.ext_handle)
    b.m.execute_script("document.getElementById('exportBtn').click();")
    b.m.switch_to_window(b.content_handle)
    b.wait_downloads_settled()
    files = b.files()
    check("export: settings file saved in root, untouched", files == ["sitesort-settings.json"], files)
    if files:
        try:
            json.loads((b.dl_dir / files[0]).read_text(encoding="utf-8"))
            check("export: valid JSON", True)
        except Exception as e:
            check("export: valid JSON", False, e)


@test
def content_changed_on_refetch(b):
    fresh(b)
    b.click_link(f"{A}/flip?k={time.time()}")
    b.wait_downloads_settled()
    files = b.files()
    check("refetch returns HTML: original kept", len(files) == 1, files)
    if files:
        check("refetch returns HTML: real content, not the HTML page",
              (b.dl_dir / files[0]).read_bytes().startswith(b"PK-REAL"), files)
    ds = b.downloads()
    check("refetch returns HTML: discarded copy not left in list", len(ds) == 1, ds)


@test
def same_url_twice_at_once(b):
    fresh(b)
    b.goto(f"{A}/page")
    b.m.execute_script("""
        for (let i = 0; i < 2; i++) {
          const a = document.createElement('a'); a.href = '/file/twin.zip?cd=0'; a.download = 'twin.zip';
          document.body.appendChild(a); a.click();
        }
    """)
    b.wait_downloads_settled(expect_min=2)
    files = b.files()
    check("same URL twice: both sorted, none in root",
          len(files) == 2 and all(f.startswith(f"site-a.test/{D}/twin") for f in files), files)


@test
def rule_variants(b):
    rules = [
        {"id": 1, "enabled": False, "pattern": "site-a.test", "action": "ignore", "template": ""},
        {"id": 2, "enabled": True, "pattern": "*.test", "action": "custom", "template": "Web/{domain}/{ext}"},
    ]
    fresh(b, rules=rules)
    b.click_link(f"{A}/file/w.zip")
    b.wait_downloads_settled()
    check("rules: disabled rule skipped, wildcard custom template applied",
          b.files() == ["Web/site-a.test/zip/w.zip"], b.files())


@test
def host_formatting(b):
    fresh(b, dotStyle="hyphen", keepSub=False)
    b.click_link("http://docs.site-a.test:8765/file/h.zip", page="http://docs.site-a.test:8765/page")
    b.wait_downloads_settled()
    check("host fmt: subdomain dropped + hyphens", b.files() == [f"site-a-test/{D}/h.zip"], b.files())
    fresh(b)
    b.click_link("http://www.site-a.test:8765/file/www.zip", page="http://www.site-a.test:8765/page")
    b.wait_downloads_settled()
    check("host fmt: www stripped", b.files() == [f"site-a.test/{D}/www.zip"], b.files())


def private_download(b, name):
    """Open a private window, download there, close it."""
    before = set(b.m.window_handles)
    b.chrome("OpenBrowserWindow({ private: true });")
    for _ in range(50):
        new = set(b.m.window_handles) - before
        if new:
            break
        time.sleep(0.2)
    h = new.pop()
    b.m.switch_to_window(h)
    b.wait_ready()
    b.m.navigate(f"{A}/page")
    b.m.execute_script("const a = document.createElement('a'); a.href = arguments[0]; a.download = arguments[1];"
                       "document.body.appendChild(a); a.click();", script_args=[f"/file/{name}?cd=0", name])
    b.wait_downloads_settled()
    b.chrome("for (const w of Services.wm.getEnumerator('navigator:browser')) {"
             " if (PrivateBrowsingUtils.isWindowPrivate(w)) w.close(); }")
    b.m.switch_to_window(b.content_handle)


@test
def private_window(b):
    # Temporary add-ons don't get private access by default; grant it like the about:addons toggle does.
    b.chrome("""
        const { ExtensionPermissions } = ChromeUtils.importESModule("resource://gre/modules/ExtensionPermissions.sys.mjs");
        return ExtensionPermissions.add(arguments[0], { permissions: ["internal:privateBrowsingAllowed"], origins: [] }).then(() => true);
        """, ["sitesort@itstatsuya.github.io"])
    # The grant only applies after the add-on restarts (about:addons does the same).
    b.chrome("""
        const { AddonManager } = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");
        return AddonManager.getAddonByID(arguments[0]).then(a => a.reload()).then(() => true);
    """, ["sitesort@itstatsuya.github.io"])
    time.sleep(2)
    if b.ext_handle in b.m.window_handles:
        b.m.switch_to_window(b.ext_handle)
        b.m.refresh()
        b.wait_ready()
    else:
        b.ext_handle = b.open_tab(b.ext_url("options/options.html"))
    b.m.switch_to_window(b.content_handle)
    fresh(b)
    private_download(b, "priv-off.zip")
    check("private (setting off): left in root", b.files() == ["priv-off.zip"], b.files())
    fresh(b, privateWin=True)
    private_download(b, "priv-on.zip")
    check("private (setting on): sorted", b.files() == [f"site-a.test/{D}/priv-on.zip"], b.files())


@test
def background_suspended(b):
    # Make the event page go idle almost immediately so in-memory state is lost between events.
    b.chrome("Services.prefs.setIntPref('extensions.background.idle.timeout', 300);")
    try:
        fresh(b)
        time.sleep(2)
        b.click_link(f"{A}/png/after-idle.png")
        b.wait_downloads_settled()
        check("suspended bg: tiny png still sorted, no root copy", b.files() == [f"site-a.test/{D}/after-idle.png"], b.files())
        b.click_link(f"{A}/slow/idle.iso?size=400000&secs=4")
        b.wait_downloads_settled(timeout=30)
        check("suspended bg: slow download sorted, no leftovers", b.files() == sorted([f"site-a.test/{D}/after-idle.png", f"site-a.test/{D}/idle.iso"]), b.files())
    finally:
        b.chrome("Services.prefs.clearUserPref('extensions.background.idle.timeout');")


def main():
    global DEFAULTS
    serve()
    b = Browser(EXT_DIR, RUNS_DIR).start()
    try:
        DEFAULTS = b.get_settings()
        for fn in TESTS:
            if ONLY and fn.__name__ not in ONLY:
                continue
            try:
                fn(b)
            except Exception as e:
                check(f"{fn.__name__}: crashed", False, f"{e}\n{traceback.format_exc()[-800:]}")
        errs = b.extension_errors()
        print(f"\nextension console errors/warnings: {len(errs)}")
        for e in errs:
            print("  ", e[:300])
    finally:
        b.stop()
    failed = [r for r in results if not r[1]]
    print(f"\n{len(results) - len(failed)}/{len(results)} checks passed")
    for name, _, detail in failed:
        print(f"  FAIL {name}: {detail}")
    sys.exit(1 if failed else 0)


main()
