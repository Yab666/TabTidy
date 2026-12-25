"""Run on Windows from the project root. Only the test browser's native menu is invoked."""

from fixture import OUT, ROOT, browser, server
from smoke import button, nav, card, check_layout, model, stream_answer, WATCH_ANSWERS, check_stream_frames
from playwright.sync_api import sync_playwright, expect
import ctypes
from ctypes import wintypes
import subprocess
import sys


def save_quote(ctx, article, target):
    cdp = ctx.browser.new_browser_cdp_session()
    process = next(
        b["id"] for b in cdp.send("SystemInfo.getProcessInfo")["processInfo"] if b["type"] == "browser"
    )
    article.bring_to_front()
    article.wait_for_timeout(720)
    user = ctypes.windll.user32

    def focus():
        active = wintypes.DWORD()
        user.GetWindowThreadProcessId(user.GetForegroundWindow(), ctypes.byref(active))
        return active.value == process

    @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    def activate(hwnd, arg):
        pid = wintypes.DWORD()
        user.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
        if pid.value == process and user.IsWindowVisible(hwnd):
            user.SetForegroundWindow(hwnd)
            return False
        return True

    article.locator(target).evaluate("el=>el.scrollIntoView({block:'center',behavior:'instant'})")
    article.locator(target).click(click_count=3, position={"x": 35, "y": 10})
    quote = article.evaluate("window.getSelection().toString()").strip()
    assert quote
    for attempt in range(3):
        if attempt:
            article.bring_to_front()
            article.keyboard.press("Escape")
            article.wait_for_timeout(380)
            article.locator(target).click(click_count=3, position={"x": 35, "y": 10})
        if not focus():
            user.EnumWindows(activate, 0)
            article.wait_for_timeout(180)
        # Edge can still be showing its selection toolbar just after the third click.
        # A right click at that instant dismisses the toolbar instead of opening the menu.
        article.wait_for_timeout(580 + attempt * 320)
        if attempt:
            article.keyboard.press("Escape")
            article.wait_for_timeout(200)
        assert article.evaluate("window.getSelection().toString()").strip() == quote
        article.locator(target).click(button="right", position={"x": 35, "y": 10})
        article.wait_for_timeout(450)
        result = subprocess.run(
            [
                "powershell.exe",
                "-NoProfile",
                "-File",
                str(ROOT / "tests/e2e/menu.ps1"),
                "-BrowserProcess",
                str(process),
            ],
            timeout=16,
            creationflags=subprocess.CREATE_NO_WINDOW,
            capture_output=True,
        )
        if not result.returncode:
            break
    if result.returncode:
        print(
            "Menu status:",
            result.stdout.decode(errors="replace")[:250],
            result.stderr.decode(errors="replace")[:460],
        )
        result.check_returncode()
    return quote


def read(ctx, p, w, base, http, name):
    article = ctx.new_page()
    article.goto(base + "/login")
    article.locator("a").click()
    quote = save_quote(ctx, article, "#target")
    p.bring_to_front()
    saved = card(p, "阅读笔记 private")
    expect(saved.locator(".excerpt-count")).to_be_visible(timeout=9000)
    expect(p.locator("[name=sort]")).to_have_value("recent")
    for choice in ["hasExcerpts", "hasText"]:
        p.locator("[name=filter]").select_option(choice)
        expect(p.locator(".bookmarks .bookmark")).to_have_count(1)
        expect(saved).to_be_visible()
    p.locator("[name=filter]").select_option("all")
    saved.locator(".excerpt-count").click()
    expect(p.locator(".details")).to_contain_text(quote)
    check_layout(p, name + "-excerpt")
    with ctx.expect_page() as opened:
        p.locator(".quote").click()
    source = opened.value
    source.wait_for_load_state()
    source.wait_for_timeout(800)
    assert "#:~:text=" in source.url and source.evaluate("scrollY") > 1000, source.url
    source.screenshot(path=OUT / ("v010-" + name + "-anchor.png"))
    source.close()
    p.bring_to_front()
    ctx.set_offline(True)
    try:
        button(p, "离线阅读快照").click()
        expect(p.locator(".reader")).to_contain_text("恒星图谱")
        check_layout(p, name + "-offline")
        p.keyboard.press("Escape")
        expect(p.locator(".details")).to_be_visible()
        p.keyboard.press("Escape")
        p.reload()
        expect(card(p, "阅读笔记 private")).to_be_visible()
        p.bring_to_front()
        p.wait_for_timeout(250)
        p.keyboard.press("Control+k")
        q = p.locator(".spotlight input")
        q.fill("offline preview")
        expect(p.locator(".hit mark").first).to_contain_text("offline preview")
        expect(p.locator(".hit").first).to_contain_text("重点摘录")
        q.fill("恒星图谱")
        expect(p.locator(".hit").first).to_contain_text("网页正文")
        check_layout(p, name + "-search")
        p.keyboard.press("Escape")
    finally:
        ctx.set_offline(False)
    assert not http.calls
    another = save_quote(ctx, article, "article h1")
    article.wait_for_timeout(400)
    p.bring_to_front()
    expect(saved.locator(".excerpt-count")).to_contain_text("2")
    assert len(w.evaluate("url=>chrome.bookmarks.search({url})", article.url)) == 1
    assert another != quote
    model(p, base)
    p.keyboard.press("Control+k")
    field = p.locator(".spotlight input")
    field.fill("怎么设置 offline preview？")
    before = len(http.calls)
    expect(p.locator(".spotlight .hit").first).to_be_visible()
    assert before == len(http.calls)
    p.evaluate(WATCH_ANSWERS)
    with stream_answer(http) as finish:
        field.press("Enter")
        expect(p.locator(".turn .answer")).to_have_text("本机资料")
        expect(p.locator(".turn .panel-result, .turn small")).to_have_count(0)
        expect(button(p, "停止")).to_be_visible()
        finish.set()
        expect(p.locator(".turn .answer")).to_have_text("本机资料提到了预览设置。")
        expect(p.locator(".turn .quote")).to_contain_text(quote)
        expect(p.locator(".turn h2")).to_have_text("相关收藏")
    check_stream_frames(p.evaluate("window.finishWatching()"))
    check_layout(p, name + "-answer")
    assert len(http.calls) == before + 1
    print(
        name,
        "native selection menu, scoped quotes, anchor, offline reader, local search and cited HTTP answer OK",
        flush=True,
    )


def tabs(ctx, p, w, base, http, name):
    internal = [ctx.new_page(), ctx.new_page()]
    internal[1].goto("chrome://version" if name == "chrome" else "edge://version")
    pages = []
    for i in ["alpha", "beta"]:
        current = ctx.new_page()
        current.goto(base + "/doc/" + i)
        pages.append(current)
    p.bring_to_front()
    nav(p, "当前标签")
    p.locator("select[name=window]").select_option("current")
    expect(p.locator(".tab-row")).to_have_count(3)
    expect(p.locator(".tab-row strong")).to_have_text(["阅读笔记 private", "阅读笔记 alpha", "阅读笔记 beta"])
    expect(p.locator("[name=closeAfterSave]")).not_to_be_checked()
    for i in ["alpha", "beta"]:
        p.locator(".tab-row", has_text=i).locator("input").check()
    button(p, "存为新文件夹").click()
    expect(p.locator("dialog [name=closeAfterSave]")).not_to_be_checked()
    p.locator("dialog [name=closeAfterSave]").check()
    expect(p.locator(".tab-options [name=closeAfterSave]")).to_be_checked()
    p.locator("dialog [name=group]").fill("活动资料")
    button(p.locator("dialog"), "保存").click()
    expect(p.locator("dialog")).to_have_count(0)
    expect(p.locator(".tab-row")).to_have_count(1)
    expect(p.locator(".tab-row strong")).to_have_text("阅读笔记 private")
    assert all(page.is_closed() for page in pages)
    assert all(not page.is_closed() for page in [p, *internal])
    folder = p.locator(".tree-row", has_text="活动资料")
    expect(folder).to_contain_text("2")
    folder.locator("a").click()
    expect(p.locator("[name=sort]")).to_have_value("default")
    expect(p.locator(".bookmarks .bookmark")).to_have_count(2)
    expect(p.locator('.bookmarks [aria-label="离线阅读"]')).to_have_count(2)
    button(p, "打开整组").click()
    expect(p.locator(".toast")).to_contain_text("2 / 2")
    group = w.evaluate("""async() => {
      const [group]=await chrome.tabGroups.query({title:'活动资料'});
      return (await chrome.tabs.query({groupId:group.id})).map(tab=>tab.url||tab.pendingUrl)
    }""")
    assert group == [base + "/doc/alpha", base + "/doc/beta"], group
    p.locator('.top-actions [aria-label="更多操作"]').click()
    button(p.locator(".menu:popover-open"), "补全信息").click()
    p.locator(".sheet .primary").click()
    expect(p.locator(".item-summary").first).to_contain_text("用于测试")
    count = len(http.calls)
    p.keyboard.press("Control+k")
    q = p.locator(".spotlight input")
    q.fill("免费抠图")
    expect(p.locator(".hit").first).to_contain_text("用途关键词")
    expect(p.locator(".hit").first).to_contain_text("抠图")
    assert count == len(http.calls)
    p.keyboard.press("Escape")
    nav(p, "当前标签")
    # Fail one of two native writes for the identical URL. The failed tab must survive.
    copies = [ctx.new_page(), ctx.new_page()]
    for i, page in enumerate(copies):
        page.goto(base + "/doc/same")
        page.evaluate("i => document.title = '同址页面 ' + i", i)
    p.bring_to_front()
    for i in range(2):
        p.locator(".tab-row", has_text="同址页面 " + str(i)).locator("input").check()
    p.evaluate("""() => {
      const create = chrome.bookmarks.create
      chrome.bookmarks.create = data => data.title === '同址页面 0'
        ? Promise.reject(new Error('controlled failure')) : create(data)
    }""")
    p.locator(".tab-options [name=closeAfterSave]").check()
    button(p, "收藏所选网页").click()
    expect(p.locator(".toast")).to_contain_text("已收藏 1 / 2 页")
    expect(p.locator(".tab-row", has_text="同址页面 1")).to_have_count(0)
    assert not copies[0].is_closed() and copies[1].is_closed()
    assert not p.is_closed() and all(not tab.is_closed() for tab in internal)
    assert [b["title"] for b in w.evaluate("url=>chrome.bookmarks.search({url})", copies[0].url)] == ["同址页面 1"]
    print(name, "internal tabs filtered, successful writes only closed, DOM captures, native group, intent lookup OK", flush=True)


def run(name):
    with (
        sync_playwright() as pw,
        server() as (base, http),
        browser(pw, name, headed=True) as (ctx, p, w, errors),
    ):
        try:
            read(ctx, p, w, base, http, name)
            tabs(ctx, p, w, base, http, name)
            assert not errors, errors
        except Exception:
            p.screenshot(path=OUT / ("v010-" + name + "-reading-failure.png"))
            print("browser errors", errors, "page state", p.locator("body").inner_text()[:420], flush=True)
            raise


if __name__ == "__main__":
    for name in sys.argv[1:] or ["chrome", "msedge"]:
        run(name)
