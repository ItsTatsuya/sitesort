"""UI tests for the SiteSort options page and popup, driven over Marionette."""
import json
import sys
import time
import traceback

sys.path.insert(0, str(__import__("pathlib").Path(__file__).resolve().parent))
from server import serve  # noqa: E402
from browser import EXT_DIR, RUNS_DIR, Browser  # noqa: E402

# Usage: python <this file> [comma,separated,test,names]
ONLY = set(sys.argv[1].split(",")) if len(sys.argv) > 1 and sys.argv[1] else None
A = "http://site-a.test:8765"

results = []
DEFAULTS = None


def check(name, cond, detail=""):
    results.append((name, bool(cond), detail))
    print(("PASS " if cond else "FAIL ") + name + ("" if cond else f"  -- {detail}"), flush=True)


def wait_for(fn, timeout=5, interval=0.1):
    end = time.time() + timeout
    val = None
    while time.time() < end:
        val = fn()
        if val:
            return val
        time.sleep(interval)
    return val


class Page:
    """A tab we can run scripts in without stealing focus."""

    def __init__(self, b, handle):
        self.b, self.h = b, handle

    def js(self, script, args=None):
        self.b.m.switch_to_window(self.h, focus=False)
        return self.b.m.execute_script(script, script_args=args or [])

    def text(self, sel):
        return self.js("const n = document.querySelector(arguments[0]); return n ? n.textContent.trim() : null;", [sel])

    def click(self, sel):
        return self.js("document.querySelector(arguments[0]).click();", [sel])

    def typ(self, sel, value):
        """Replace an input's value the way typing does (fires input events)."""
        self.js("""
            const n = document.querySelector(arguments[0]);
            n.focus(); n.value = arguments[1];
            n.dispatchEvent(new Event('input', { bubbles: true }));
        """, [sel, value])

    def reload(self):
        self.js("location.reload();")
        time.sleep(0.8)
        self.b.m.switch_to_window(self.h, focus=False)
        self.b.wait_ready()


def reset(b, **patch):
    s = json.loads(json.dumps(DEFAULTS))
    s.update(patch)
    b.set_settings(s)
    b.ext("await browser.storage.local.set({ sitesort_recent_v1: [] }); return true;")
    time.sleep(0.3)


def open_options(b):
    h = b.open_tab(b.ext_url("options/options.html"))
    b.m.switch_to_window(b.content_handle)
    return Page(b, h)


def open_popup(b, site_url=f"{A}/page"):
    """Popup page in a background tab, so tabs.query({active}) still returns the website tab."""
    b.goto(site_url)
    before = set(b.m.window_handles)
    b.chrome("gBrowser.addTab(arguments[0], { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal(), inBackground: true });",
             [b.ext_url("popup/popup.html")])
    h = wait_for(lambda: (set(b.m.window_handles) - before) or None)
    h = h.pop()
    p = Page(b, h)
    # The new tab may still be about:blank for a moment, so tolerate a missing element.
    ready = wait_for(lambda: p.js("const d = document.getElementById('activeDomain');"
                                  "return document.readyState === 'complete' && !!d && d.textContent !== 'No active website';"), timeout=10)
    if not ready:
        raise RuntimeError("popup page did not finish loading")
    time.sleep(0.3)
    return p


def close(b, page):
    b.m.switch_to_window(page.h, focus=False)
    b.m.close()
    b.m.switch_to_window(b.content_handle)


TESTS = []


def test(fn):
    TESTS.append(fn)
    return fn


# ---------------- Options page ----------------

@test
def options_renders(b):
    reset(b)
    p = open_options(b)
    try:
        counts = p.js("""return {
            presets: document.querySelectorAll('#presetGroup .preset-btn').length,
            tokens: document.querySelectorAll('#tokenRow .token-btn').length,
            crumbs: document.querySelectorAll('#pathBar .crumb').length,
            rules: document.querySelectorAll('#rulesBody .rule-item').length,
            types: document.querySelectorAll('#typeGrid .type-card').length,
            icons: document.querySelectorAll('[data-icon]').length,
            ver: document.getElementById('brandVer').textContent,
            activePreset: document.querySelector('#presetGroup .preset-btn.active')?.textContent
        };""")
        check("options: everything renders", counts["presets"] == 6 and counts["tokens"] == 8 and counts["crumbs"] >= 5
              and counts["rules"] == 1 and counts["types"] == 6 and counts["icons"] == 0, counts)
        check("options: version from manifest", counts["ver"] == "Version " + json.loads((EXT_DIR / "manifest.json").read_text())["version"], counts["ver"])
        check("options: default preset highlighted", counts["activePreset"] == "Site / Y / M / D", counts)
        p.click('.nav-item[data-tab="rules"]')
        tab = p.js("return { title: document.getElementById('pageTitle').textContent, rulesHidden: document.getElementById('tab-rules').classList.contains('hidden'), sel: document.querySelector('.nav-item[data-tab=rules]').getAttribute('aria-selected') };")
        check("options: tab switching", tab == {"title": "Site rules", "rulesHidden": False, "sel": "true"}, tab)
        p.click('.nav-item[data-tab="types"]')
        check("options: preview hidden on File types", p.js("return document.getElementById('previewCard').classList.contains('hidden');"))
    finally:
        close(b, p)


@test
def options_autosave(b):
    reset(b)
    p = open_options(b)
    try:
        p.click("#optKeepSub")
        check("autosave: switch saved immediately", wait_for(lambda: b.get_settings()["keepSub"] is False), b.get_settings()["keepSub"])
        p.typ("#templateInput", "{site}/{ext}")
        check("autosave: template saved after debounce", wait_for(lambda: b.get_settings()["template"] == "{site}/{ext}", 4))
        path = p.js("return [...document.querySelectorAll('#pathBar .crumb')].map(c => c.textContent).join('/');")
        check("autosave: preview follows template", path == "Downloads/arxiv.org/pdf/paper-2612.pdf", path)
        state = p.text("#saveStateText")
        check("autosave: status indicator", state in ("Saved", "All changes saved"), state)
        p.click('#presetGroup .preset-btn:nth-child(3)')  # Site / Y-M-D
        s = wait_for(lambda: (lambda s: s if s["template"] == "{site}/{year}-{month}-{day}" else None)(b.get_settings()), 4)
        check("autosave: preset saves template + date layout", s and s["dateLayout"] == "single", s and s["template"])
        p.js("const s = document.getElementById('optDateLayout'); s.value = 'ym'; s.dispatchEvent(new Event('change'));")
        check("date grouping rewrites template", wait_for(lambda: b.get_settings()["template"] == "{site}/{year}/{month}"), b.get_settings()["template"])
        p.click("#optUseType")
        check("group by type inserts {type}", wait_for(lambda: b.get_settings()["template"] == "{site}/{type}/{year}/{month}"), b.get_settings()["template"])
        p.click('#conflictGroup [data-conflict="overwrite"]')
        check("conflict segmented saved", wait_for(lambda: b.get_settings()["conflict"] == "overwrite"))
        p.typ("#optMinKb", "-5")
        check("minKb negative clamps to 0", wait_for(lambda: b.get_settings()["minKb"] == 0, 3), b.get_settings()["minKb"])
        p.typ("#optMinKb", "12.7")
        check("minKb decimals floor", wait_for(lambda: b.get_settings()["minKb"] == 12, 3), b.get_settings()["minKb"])
        p.typ("#baseFolderInput", "Sorted/Web")
        check("base folder saved", wait_for(lambda: b.get_settings()["baseFolder"] == "Sorted/Web", 3))
        p.typ("#templateInput", "{site}")
        p.js("document.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true }));")
        check("ctrl+s flushes immediately", wait_for(lambda: b.get_settings()["template"] == "{site}", 0.35), b.get_settings()["template"])
    finally:
        close(b, p)


@test
def options_external_changes(b):
    reset(b)
    p = open_options(b)
    try:
        # Edit pending (debounced), then pause happens elsewhere (popup/background).
        p.typ("#templateInput", "{site}/{year}")
        b.ext("return await browser.runtime.sendMessage({ type: 'sitesort:pause', label: 'manual', durationMs: 0 });")
        time.sleep(1.2)
        s = b.get_settings()
        check("external pause doesn't lose typed edit", s["template"] == "{site}/{year}", s["template"])
        check("typed edit doesn't undo external pause", s["enabled"] is False, s["enabled"])
        ui = p.js("return { card: document.getElementById('statusCard').classList.contains('paused'), toggle: document.getElementById('globalToggle').checked, title: document.getElementById('globalStatusText').textContent };")
        check("status card shows paused", ui == {"card": True, "toggle": False, "title": "Paused"}, ui)
        # Idle page picks up changes made elsewhere.
        b.set_settings({"stripWww": False, "fallback": "_other"})
        ok = wait_for(lambda: p.js("return !document.getElementById('optStripWww').checked && document.getElementById('optFallback').value === '_other';"))
        check("idle page reflects external settings change", ok)
        p.click("#globalToggle")
        check("sidebar toggle resumes", wait_for(lambda: b.get_settings()["enabled"] is True))
    finally:
        close(b, p)


@test
def options_rules(b):
    reset(b, rules=[])
    p = open_options(b)
    try:
        p.click('.nav-item[data-tab="rules"]')
        empty = p.text("#rulesBody .rule-empty")
        check("rules: empty state", empty and "Every download uses your default template" in empty, empty)
        p.click("#optAllowlistOnly")
        check("allowlist toggle saved", wait_for(lambda: b.get_settings()["allowlistOnly"] is True))
        empty = p.text("#rulesBody .rule-empty")
        check("rules: allowlist empty-state message", empty and "Allowlist mode is on" in empty, empty)
        badge = p.text("#previewBadge")
        check("preview: not-on-allowlist badge", badge == "Not on allowlist", badge)

        p.js("document.querySelector('#addRuleForm button[type=submit]').click();")
        check("add rule: empty pattern rejected", b.get_settings()["rules"] == [] and p.text("#toast") == "Enter a site first", p.text("#toast"))

        tpl_hidden = p.js("return document.getElementById('newRuleTemplateField').classList.contains('hidden');")
        check("add rule: template hidden for Allow", tpl_hidden)
        p.typ("#newRulePattern", "arxiv.org")
        p.js("document.querySelector('#addRuleForm button[type=submit]').click();")
        rules = wait_for(lambda: b.get_settings()["rules"])
        check("add rule: allow rule stored", rules and rules[0]["pattern"] == "arxiv.org" and rules[0]["action"] == "allow", rules)
        check("add rule: pattern field cleared", p.js("return document.getElementById('newRulePattern').value;") == "")
        badge = p.text("#previewBadge")
        check("preview: allowed badge after rule", badge == "Allowed: arxiv.org", badge)

        p.click('#newRuleAction [data-action="custom"]')
        p.typ("#newRulePattern", "*.github.com")
        p.typ("#newRuleTemplate", "{site}/{type}")
        p.js("document.querySelector('#addRuleForm button[type=submit]').click();")
        rules = wait_for(lambda: (lambda r: r if len(r) == 2 else None)(b.get_settings()["rules"]))
        check("add rule: custom rule stored on top with template",
              rules and rules[0]["pattern"] == "*.github.com" and rules[0]["template"] == "{site}/{type}", rules)
        items = p.js("return [...document.querySelectorAll('#rulesBody .rule-item')].map(li => li.querySelector('.rule-pattern').textContent + '|' + li.querySelector('.badge').textContent);")
        check("rules list renders in order", items == ["*.github.com|Custom", "arxiv.org|Allow"], items)
        check("nav count updates", p.text("#rulesCount") == "2")

        p.js("document.querySelector('#rulesBody .rule-item:nth-child(2) input[type=checkbox]').click();")
        check("rule switch disables rule", wait_for(lambda: b.get_settings()["rules"][1]["enabled"] is False))
        p.js("document.querySelector('#rulesBody .rule-item:nth-child(1) .icon-btn').click();")
        rules = wait_for(lambda: (lambda r: r if len(r) == 1 else None)(b.get_settings()["rules"]))
        check("remove rule removes only that rule", rules and rules[0]["pattern"] == "arxiv.org", rules)

        p.click('.nav-item[data-tab="options"]')
        p.js("const s = document.getElementById('sampleSelect'); s.value = 'gh'; s.dispatchEvent(new Event('change'));")
        p.click("#previewBadge")
        check("preview badge links to rules tab", p.text("#pageTitle") == "Site rules", p.text("#pageTitle"))
    finally:
        close(b, p)


@test
def options_types(b):
    reset(b)
    p = open_options(b)
    try:
        p.click('.nav-item[data-tab="types"]')
        p.typ("#testExtInput", "song.MP3")
        res = p.js("return { badge: document.getElementById('testExtResult').textContent, matched: document.querySelector('.type-card.matched')?.dataset.key, hit: document.querySelector('.ext-chip.hit')?.dataset.ext };")
        check("types: filename tester", res == {"badge": "Audio", "matched": "Audio", "hit": "mp3"}, res)

        p.js("""const card = document.querySelector('.type-card[data-key="Documents"]');
                card.querySelector('.ext-add input').value = '.WEBP';
                card.querySelector('.ext-add button').click();""")
        types = wait_for(lambda: (lambda t: t if "webp" in t["Documents"] else None)({t["key"]: t["exts"] for t in b.get_settings()["types"]}))
        check("types: adding existing ext moves it between categories",
              types and "webp" not in types["Images"], types and (types["Images"], types["Documents"]))
        check("types: move toast", "moved from Images" in (p.text("#toast") or ""), p.text("#toast"))

        before = len(b.get_settings()["types"][0]["exts"])
        p.js("""const card = document.querySelector('.type-card[data-key="Images"]');
                card.querySelector('.ext-add input').value = 'bad ext';
                card.querySelector('.ext-add button').click();""")
        time.sleep(0.5)
        check("types: invalid extension rejected", len(b.get_settings()["types"][0]["exts"]) == before)

        p.js("document.querySelector('.type-card[data-key=\"Images\"] .ext-chip[data-ext=\"jpg\"] button').click();")
        check("types: remove chip", wait_for(lambda: "jpg" not in b.get_settings()["types"][0]["exts"]))
        p.js("document.querySelector('.type-card[data-key=\"Audio\"] .type-head input').click();")
        check("types: category switch off", wait_for(lambda: next(t for t in b.get_settings()["types"] if t["key"] == "Audio")["enabled"] is False))
        res = p.js("return document.getElementById('testExtResult').textContent;")
        check("types: disabled category no longer matches", res == "Other", res)
    finally:
        close(b, p)


@test
def options_import_export_reset(b):
    reset(b, enabled=False, pauseLabel="manual")
    p = open_options(b)
    try:
        def import_text(text):
            p.js("""
                const dt = new DataTransfer();
                dt.items.add(new File([arguments[0]], 'in.json', { type: 'application/json' }));
                const inp = document.getElementById('importFileInput');
                inp.files = dt.files;
                inp.dispatchEvent(new Event('change'));
            """, [text])
            time.sleep(1)

        import_text("{ not json")
        check("import: invalid JSON shows error", "isn't valid" in (p.text("#toast") or ""), p.text("#toast"))
        import_text("[1,2,3]")
        check("import: non-object JSON rejected", "isn't valid" in (p.text("#toast") or ""), p.text("#toast"))
        import_text(json.dumps({"template": "{domain}/{year}", "enabled": True,
                                "rules": [{"id": 1, "pattern": "a.com", "action": "ignore"}, {"id": 1, "pattern": "b.com", "action": "allow"}]}))
        s = b.get_settings()
        check("import: settings applied", s["template"] == "{domain}/{year}", s["template"])
        check("import: keeps current pause state", s["enabled"] is False, s["enabled"])
        check("import: duplicate rule ids repaired", len({r["id"] for r in s["rules"]}) == 2, s["rules"])
        check("import: UI re-rendered", p.js("return document.getElementById('templateInput').value;") == "{domain}/{year}")

        # Reset asks first; dismissing keeps everything.
        p.js("setTimeout(() => document.getElementById('resetBtn').click(), 0);")
        time.sleep(0.5)
        b.m.switch_to_window(p.h, focus=False)
        from marionette_driver.marionette import Alert
        Alert(b.m).dismiss()
        time.sleep(0.5)
        check("reset: cancel keeps settings", b.get_settings()["template"] == "{domain}/{year}")
        p.js("setTimeout(() => document.getElementById('resetBtn').click(), 0);")
        time.sleep(0.5)
        b.m.switch_to_window(p.h, focus=False)
        Alert(b.m).accept()
        check("reset: accept restores defaults", wait_for(lambda: b.get_settings()["template"] == "{site}/{year}/{month}/{day}"))
    finally:
        close(b, p)


# ---------------- Popup ----------------

def popup_state(p):
    return p.js("""return {
        domain: document.getElementById('activeDomain').textContent,
        pill: document.getElementById('rulePill').textContent,
        active: document.querySelector('#overrideMode .seg-btn.active')?.dataset.mode || null,
        allowVisible: !document.querySelector('#overrideMode [data-mode=allow]').classList.contains('hidden'),
        defaultLabel: document.querySelector('#overrideMode [data-mode=default]').textContent,
        tplVisible: !document.getElementById('customTplInput').classList.contains('hidden'),
        path: [...document.querySelectorAll('#miniPath .crumb')].map(c => c.textContent).join('/'),
        note: document.getElementById('miniNote').textContent,
        status: document.getElementById('statusLabel').textContent,
        disabled: document.querySelector('#overrideMode .seg-btn').disabled
    };""")


@test
def popup_site_modes(b):
    reset(b, rules=[])
    p = open_popup(b)
    try:
        st = popup_state(p)
        today = time.strftime("%Y/%m/%d")
        check("popup: shows current site", st["domain"] == "site-a.test" and st["active"] == "default" and st["pill"] == "Default", st)
        check("popup: destination preview", st["path"] == f"Downloads/site-a.test/{today}/example.pdf", st["path"])

        p.click('#overrideMode [data-mode="ignore"]')
        rules = wait_for(lambda: b.get_settings()["rules"])
        check("popup: Ignore adds exact rule", rules == [{"id": 1, "enabled": True, "pattern": "site-a.test", "action": "ignore", "template": ""}], rules)
        st = popup_state(p)
        check("popup: ignored state shown", st["pill"] == "Ignored" and st["note"] == "Ignored by rule: site-a.test", st)

        p.click('#overrideMode [data-mode="custom"]')
        time.sleep(0.5)
        st = popup_state(p)
        rules = b.get_settings()["rules"]
        check("popup: Custom converts the same rule", len(rules) == 1 and rules[0]["action"] == "custom" and rules[0]["template"] == "{site}/{type}/{year}", rules)
        check("popup: template input shown", st["tplVisible"], st)
        p.typ("#customTplInput", "Mine/{site}")
        check("popup: template typing saved", wait_for(lambda: b.get_settings()["rules"][0]["template"] == "Mine/{site}", 4), b.get_settings()["rules"])
        st = popup_state(p)
        check("popup: preview follows template", st["path"] == "Downloads/Mine/site-a.test/example.pdf", st["path"])

        p.click('#overrideMode [data-mode="default"]')
        check("popup: Default removes the site rule", wait_for(lambda: b.get_settings()["rules"] == []), b.get_settings()["rules"])
    finally:
        close(b, p)


@test
def popup_wildcard_safety(b):
    wildcard = {"id": 7, "enabled": True, "pattern": "*.test", "action": "custom", "template": "W/{site}"}
    reset(b, rules=[wildcard])
    p = open_popup(b)
    try:
        st = popup_state(p)
        check("wildcard: popup shows inherited custom", st["active"] == "custom", st)
        p.click('#overrideMode [data-mode="ignore"]')
        rules = wait_for(lambda: (lambda r: r if len(r) == 2 else None)(b.get_settings()["rules"]))
        check("wildcard: Ignore adds site rule, wildcard untouched",
              rules and rules[0]["pattern"] == "site-a.test" and rules[0]["action"] == "ignore" and rules[1] == wildcard, rules)
        p.click('#overrideMode [data-mode="default"]')
        time.sleep(0.6)
        rules = b.get_settings()["rules"]
        check("wildcard: Default shadows wildcard with an Allow rule (not deleting it)",
              len(rules) == 2 and rules[0]["action"] == "allow" and rules[1] == wildcard, rules)
        st = popup_state(p)
        check("wildcard: popup shows Default", st["active"] == "default" and st["path"].startswith("Downloads/site-a.test/"), st)
        p.typ("#customTplInput", "x")  # hidden input, should not touch the wildcard
        p.click('#overrideMode [data-mode="custom"]')
        time.sleep(0.6)
        rules = b.get_settings()["rules"]
        check("wildcard: Custom edits only the site rule", rules[1] == wildcard and rules[0]["action"] == "custom", rules)
    finally:
        close(b, p)


@test
def popup_allowlist(b):
    reset(b, rules=[], allowlistOnly=True)
    p = open_popup(b)
    try:
        st = popup_state(p)
        check("allowlist popup: Allow shown, Default reads Off", st["allowVisible"] and st["defaultLabel"] == "Off", st)
        check("allowlist popup: not-allowlisted state", st["pill"] == "Not allowlisted" and st["note"] == "Not on allowlist", st)
        check("allowlist popup: status line", st["status"] == "Sorting allowlisted sites only.", st["status"])
        p.click('#overrideMode [data-mode="allow"]')
        rules = wait_for(lambda: b.get_settings()["rules"])
        check("allowlist popup: Allow adds allow rule", rules and rules[0]["action"] == "allow", rules)
        st = popup_state(p)
        check("allowlist popup: allowed state", st["pill"] == "Allowed" and st["active"] == "allow" and not st["note"], st)
        p.click('#overrideMode [data-mode="default"]')
        check("allowlist popup: Off removes it", wait_for(lambda: b.get_settings()["rules"] == []))
    finally:
        close(b, p)


@test
def popup_pause_and_recent(b):
    reset(b)
    b.ext("""await browser.storage.local.set({ sitesort_recent_v1: [
        { id: 999, filename: 'photo.png', folder: 'site-a.test/2026/12/21', timestamp: Date.now() - 120000 },
        { id: 998, filename: 'noext', folder: 'site-a.test/2026/12/21', timestamp: Date.now() - 3 * 86400000 } ] }); return true;""")
    p = open_popup(b)
    try:
        rec = p.js("return [...document.querySelectorAll('.recent-item')].map(r => [r.querySelector('.file-tile').textContent, r.querySelector('.file-tile').dataset.cat, r.querySelector('.recent-time').textContent]);")
        check("popup recent: tiles + relative time", rec == [["png", "Images", "2m"], ["—", "Other", "3 days"]], rec)
        p.click('#pauseRow [data-pause="1h"]')
        s = wait_for(lambda: (lambda s: s if not s["enabled"] else None)(b.get_settings()))
        check("popup pause: 1 hour", s and s["pauseLabel"] == "1h" and s["pauseUntil"] > time.time() * 1000, s)
        st = popup_state(p)
        check("popup pause: header shows remaining time", st["status"].startswith("Paused · Resumes in"), st["status"])
        check("popup pause: button active", p.js("return document.querySelector('#pauseRow [data-pause=\"1h\"]').classList.contains('active');"))
        p.click('#pauseRow [data-pause="1h"]')
        check("popup pause: clicking again resumes", wait_for(lambda: b.get_settings()["enabled"] is True))
        p.click("#masterToggle")
        check("popup master toggle pauses", wait_for(lambda: b.get_settings()["enabled"] is False))
        p.click("#masterToggle")
        wait_for(lambda: b.get_settings()["enabled"] is True)

        # Live update when a download is sorted while the popup is open.
        b.click_link(f"{A}/file/live.zip")
        b.wait_downloads_settled()
        live = wait_for(lambda: p.js("return document.querySelector('.recent-item .recent-file')?.textContent;") == "live.zip")
        check("popup recent: updates live while open", live, p.js("return document.querySelector('.recent-item .recent-file')?.textContent;"))
        p.click("#clearRecentBtn")
        check("popup recent: clear", wait_for(lambda: b.recent() == []) and p.js("return !!document.querySelector('.recent-empty');"))
    finally:
        close(b, p)
        b.clear_downloads()


@test
def popup_non_web_tab(b):
    reset(b)
    p = open_popup(b, site_url="about:blank")
    try:
        st = popup_state(p)
        check("popup on non-web tab: disabled + message",
              st["domain"] == "Not a web page" and st["disabled"] and "Open a website" in st["note"], st)
    finally:
        close(b, p)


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
                check(f"{fn.__name__}: crashed", False, f"{e}\n{traceback.format_exc()[-900:]}")
                try:
                    b.m.switch_to_window(b.content_handle)
                except Exception:
                    pass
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
