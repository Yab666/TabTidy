"""Interact with the real native side panel target, separate from Playwright tabs."""

from fixture import OUT, browser, server
from smoke import button, card, model, stream_answer, WATCH_ANSWERS, check_stream_frames
from wave2 import shadow_button
from matrix import ARTICLES, photo_notes
from playwright.sync_api import sync_playwright, expect
import base64
import json
import sys
import time


class Panel:
    def __init__(self, ctx, page, url):
        self.page = page
        self.session = ctx.browser.new_browser_cdp_session()
        targets = self.session.send("Target.getTargets")["targetInfos"]
        panel = next(t for t in targets if t["url"] == url)
        self.id = self.session.send(
            "Target.attachToTarget", {"targetId": panel["targetId"], "flatten": False}
        )["sessionId"]
        self.counter = 0
        self.results = {}
        self.errors = []
        self.session.on("Target.receivedMessageFromTarget", self.reply)
        self.call("Runtime.enable")
        self.call("Log.enable")

    def reply(self, data):
        if data.get("sessionId") == self.id:
            value = json.loads(data["message"])
            params = value.get("params", {})
            if (value.get("method") == "Runtime.exceptionThrown" or
                params.get("type") == "error" or params.get("entry", {}).get("level") == "error"):
                self.errors.append(value)
            if "id" in value:
                self.results[value["id"]] = value

    def call(self, method, **params):
        self.counter += 1
        cmd = {"id": self.counter, "method": method, "params": params}
        self.session.send("Target.sendMessageToTarget", {"sessionId": self.id, "message": json.dumps(cmd)})
        deadline = time.monotonic() + 6
        while self.counter not in self.results:
            if time.monotonic() > deadline:
                raise TimeoutError(method)
            self.page.wait_for_timeout(35)
        result = self.results.pop(self.counter)
        assert "error" not in result, result.get("error")
        return result["result"]

    def evaluate(self, expression):
        result = self.call("Runtime.evaluate", expression=expression, returnByValue=True)
        assert "exceptionDetails" not in result, result.get("exceptionDetails")
        return result["result"].get("value")

    def wait(self, expression):
        deadline = time.monotonic() + 7
        while not self.evaluate(expression):
            if time.monotonic() > deadline:
                raise AssertionError((expression, self.evaluate("document.body.innerText.slice(0,320)")))
            self.page.wait_for_timeout(80)

    def click(self, selector):
        x, y = self.evaluate(
            """(() => {
          const box=document.querySelector(%s).getBoundingClientRect()
          return [box.x+box.width/2,box.y+box.height/2]
        })()"""
            % json.dumps(selector)
        )
        for kind in ["mousePressed", "mouseReleased"]:
            self.call("Input.dispatchMouseEvent", type=kind, x=x, y=y, button="left", clickCount=1)

    def layout(self):
        assert self.evaluate("""(() => {
            const root = document.documentElement
            const boxes = document.querySelectorAll('.panel-stage,.panel-top,.panel-composer,.page-actions,.msg-reply,.shortcuts')
            return root.scrollWidth <= innerWidth && root.scrollHeight <= innerHeight &&
              [...boxes].every(b => b.scrollWidth <= b.clientWidth + 1) &&
              getComputedStyle(document.activeElement).outlineStyle === 'none'
        })()"""), self.evaluate("[innerWidth, innerHeight, document.activeElement.className, getComputedStyle(document.activeElement).outline, document.activeElement.matches(':focus-visible'), document.body.innerText]")

    def review(self, state):
        self.page.wait_for_timeout(350)
        self.layout()
        try:
            for width in ((380,) if state in ("navy-idle", "warm-idle", "graphite-idle") else (320, 360, 460, 380)):
                self.call("Emulation.setDeviceMetricsOverride", width=width, height=760,
                          deviceScaleFactor=1, mobile=False)
                self.wait("innerWidth === %d && innerHeight === 760" % width)
                self.layout()
            self.page.wait_for_timeout(300)
            shot = self.call("Page.captureScreenshot", format="png")
            filename = "showcase-sidepanel.png" if state == "showcase" else "panel-380-" + state + ".png"
            (OUT / filename).write_bytes(base64.b64decode(shot["data"]))
        finally:
            self.call("Emulation.clearDeviceMetricsOverride")

    def submit(self, text):
        self.click("[name=panel-query]")
        self.call("Input.insertText", text=text)
        self.wait("!!document.querySelector('.send:enabled')")
        self.click(".send")

    def reset(self):
        self.click('[aria-label="新对话"]')
        self.wait("!!document.querySelector('.shortcuts')")

    def shot(self, name):
        shot = self.call("Page.captureScreenshot", format="png")
        (OUT / ("v010-" + name + "-native-panel.png")).write_bytes(base64.b64decode(shot["data"]))


def run(name):
    with (
        sync_playwright() as pw,
        server() as (base, http),
        browser(pw, name, headed=True) as (ctx, p, w, errors),
    ):
        commands = w.evaluate("chrome.commands.getAll()")
        assert any(c["name"] == "open-spotlight" and c["shortcut"] == "Alt+K" for c in commands), commands
        current = ctx.new_page()
        current.goto(base + "/doc/actual")
        current.bring_to_front()
        current.wait_for_timeout(450)
        # Browser accelerators require a system key event, not a page-level DOM key.
        session = ctx.new_cdp_session(current)
        for kind, code, key, vk, mod in [
            ("rawKeyDown", "AltLeft", "Alt", 18, 1),
            ("rawKeyDown", "KeyK", "k", 75, 1),
            ("keyUp", "KeyK", "k", 75, 1),
            ("keyUp", "AltLeft", "Alt", 18, 0),
        ]:
            session.send(
                "Input.dispatchKeyEvent",
                dict(
                    type=kind,
                    code=code,
                    key=key,
                    windowsVirtualKeyCode=vk,
                    nativeVirtualKeyCode=vk,
                    modifiers=mod,
                    isSystemKey=True,
                ),
            )
        expect(p.locator(".spotlight input")).to_be_focused()
        p.keyboard.press("Escape")
        button(p, "打开浏览器侧栏").click()
        p.wait_for_timeout(850)
        assert w.evaluate("chrome.runtime.getContexts({contextTypes:['SIDE_PANEL']})")
        current.bring_to_front()
        panel = Panel(ctx, p, w.url.replace("background.js", "sidepanel.html"))
        panel.wait("document.querySelector('.active-page')?.innerText.includes('阅读笔记 actual')")
        for internal in ["about:blank", "chrome://version" if name == "chrome" else "edge://version"]:
            tab = ctx.new_page()
            tab.goto(internal)
            tab.bring_to_front()
            assert w.evaluate("async () => (await chrome.tabs.query({active:true,currentWindow:true}))[0].url").startswith(internal)
            p.wait_for_timeout(350)
            panel.wait("!document.querySelector('.active-page, .related')")
            panel.wait("""document.querySelector('.tips') && document.querySelectorAll('.shortcuts button').length === 3
                && !!document.querySelector('textarea[name=panel-query]:enabled')""")
            panel.layout()
            if name == "chrome" and internal.startswith("chrome:"):
                panel.call("Emulation.setDeviceMetricsOverride", width=380, height=760,
                           deviceScaleFactor=1, mobile=False)
                try:
                    panel.wait("innerWidth === 380 && innerHeight === 760")
                    p.wait_for_timeout(300)
                    shot = panel.call("Page.captureScreenshot", format="png")
                    (OUT / "panel-internal-page.png").write_bytes(base64.b64decode(shot["data"]))
                finally:
                    panel.call("Emulation.clearDeviceMetricsOverride")
            tab.close()
            current.bring_to_front()
            panel.wait("document.querySelector('.active-page')?.innerText.includes('阅读笔记 actual')")
        panel.click(".active-page button.primary")
        panel.wait("document.querySelector('.toast')?.innerText.includes('保存了 1 份正文')")
        expect(card(p, "阅读笔记 actual")).to_be_attached()
        assert len(w.evaluate("url=>chrome.bookmarks.search({url})", current.url)) == 1
        panel.wait("document.querySelector('.saved')?.textContent === '已收藏'")
        panel.click('.toast .icon')
        panel.wait("!!document.querySelector('.tips[data-status=autoTips]')")
        for status, value in (("tipsOff", False), ("autoTips", True)):
            panel.click(".tips")
            panel.wait(f"!!document.querySelector('.tips[data-status={status}]')")
            assert p.evaluate("""async () => {
              const db = await new Promise(resolve => {
                const req = indexedDB.open('tabtidy-bookmarks')
                req.onsuccess = () => resolve(req.result)
              })
              const value = await new Promise(resolve => {
                const req = db.transaction('settings').objectStore('settings').get('preferences')
                req.onsuccess = () => resolve(req.result.recall)
              })
              db.close()
              return value
            }""") == value

        assert panel.evaluate("document.querySelector('textarea').clientHeight <= 23")
        assert panel.evaluate("!document.querySelector('.related')")
        search = ctx.new_page()
        search.route("https://github.com/**", lambda route: route.fulfill(
            content_type="text/html", body="<title>Search</title><main>Results</main>"))
        search.goto("https://github.com/search?q=React")
        panel.wait("document.querySelector('.related .hit')?.innerText.includes('React')")
        popup = search.locator("#tabtidy-recall")
        expect(popup).to_be_visible()
        shadow_button(ctx, search, "收藏里有 1 条相关内容")
        shadow_button(ctx, search, "不再提示此网站")
        panel.wait("!!document.querySelector('.tips[data-status=siteMuted]')")
        panel.click(".tips")
        panel.wait("!!document.querySelector('.tips[data-status=autoTips]')")
        search.reload()
        expect(popup).to_be_visible()
        shadow_button(ctx, search, "关闭并暂停提示 30 分钟")
        panel.wait("!!document.querySelector('.tips[data-status=paused]')")
        panel.click(".tips")
        panel.wait("!!document.querySelector('.tips[data-status=autoTips]')")
        search.close()
        current.bring_to_front()

        def theme(key):
            p.locator("[data-choice=" + key + "]").click()
            current.bring_to_front()
            panel.wait(f"document.documentElement.dataset.theme === '{key}'")
            panel.wait("!!document.querySelector('.active-page .saved')")

        if name == "chrome":
            for key in ("light", "navy", "warm", "graphite"):
                theme(key)
                panel.review(key + "-idle")
        else:
            theme("graphite")
        panel.click("textarea")
        panel.call("Input.insertText", text="恒星图谱")
        panel.call("Input.dispatchKeyEvent", type="rawKeyDown", key="Enter", code="Enter",
                   windowsVirtualKeyCode=13, nativeVirtualKeyCode=13)
        panel.call("Input.dispatchKeyEvent", type="keyUp", key="Enter", code="Enter",
                   windowsVirtualKeyCode=13, nativeVirtualKeyCode=13)
        panel.wait("document.querySelector('.msg-reply[data-kind=local] .hit mark')?.textContent==='恒星图谱'")
        panel.wait("!!document.querySelector('.panel-result [aria-label=离线阅读]')")
        panel.layout()
        assert panel.evaluate("""(() => {
            const mark=document.querySelector('.hit mark').getBoundingClientRect()
            const bounds=document.querySelector('.hit-body').getBoundingClientRect()
            return bounds.height<52 && mark.left>=bounds.left && mark.right<=bounds.right+1
        })()"""), "Matched passage is outside the visible search result"
        if name == "chrome":
            panel.review("graphite-local")
        panel.shot(name)
        panel.click('[aria-label="展开全屏工作台"]')
        expect(p.locator(".spotlight input")).to_have_value("恒星图谱")
        p.keyboard.press("Escape")
        current.bring_to_front()
        panel.wait("!!document.querySelector('.active-page')")
        panel.click(".panel-result .icon")
        expect(p.locator(".reader")).to_contain_text("恒星图谱")
        p.keyboard.press("Escape")
        current.bring_to_front()
        panel.reset()
        panel.click(".shortcuts button:first-child")
        panel.wait("document.querySelectorAll('.msg-reply .hit').length === 8")
        panel.layout()
        panel.submit("恒星图谱")
        panel.wait("document.querySelectorAll('.msg-reply').length === 2")
        panel.wait("""(() => {
            const stage = document.querySelector('.panel-stage')
            return stage.scrollTop > 0 && stage.scrollHeight - stage.clientHeight - stage.scrollTop <= 1
        })()""")
        panel.layout()
        panel.reset()
        panel.click(".shortcuts button:nth-child(2)")
        panel.wait("document.querySelector('.msg-reply')?.innerText.includes('收藏夹栏未分类')")
        panel.reset()
        if name == "chrome":
            notes = photo_notes(ctx, p, p)
            p.locator("[data-choice=navy]").click()
            notes[-1].bring_to_front()
            panel.wait("document.documentElement.dataset.theme === 'navy'")
            panel.wait("document.querySelector('.active-page .truncate')?.textContent.includes('山野日记')")
            panel.submit("银河拍摄")
            panel.wait("document.querySelectorAll('.msg-reply .hit mark').length >= " + str(len(ARTICLES)))
            panel.wait("!!document.querySelector('.active-page .saved')")
            panel.review("showcase")
            panel.reset()
            for note in notes:
                note.close()
            current.bring_to_front()
        panel.click(".shortcuts button:last-child")
        panel.wait("document.querySelector('.msg-reply button')?.textContent==='去配置模型'")
        panel.click(".msg-reply button")
        expect(p.locator("[name=provider]")).to_be_visible()
        model(p, base)
        theme("light")
        panel.reset()
        panel.wait("document.querySelector('.modes [aria-pressed=true]')?.textContent==='test-driver'")
        calls = http.calls.count("/v1/chat/completions")
        panel.evaluate(WATCH_ANSWERS)
        with stream_answer(http) as finish:
            panel.submit("offline preview 怎么设置？")
            panel.wait("document.querySelector('.answer')?.textContent==='本机资料'")
            panel.wait("!!document.querySelector('.stop') && !document.querySelector('.msg-reply .panel-result')")
            finish.set()
            panel.wait("document.querySelector('.answer')?.textContent==='本机资料提到了预览设置。'")
            panel.wait("document.querySelector('.msg-reply .quote')?.textContent.includes('Enable offline preview')")
            panel.wait("document.querySelector('.msg-reply h2')?.textContent==='相关收藏'")
        check_stream_frames(panel.evaluate("window.finishWatching()"))
        assert http.calls.count("/v1/chat/completions") == calls + 1
        if name == "chrome":
            panel.review("light-ai")
        panel.reset()
        with stream_answer(http) as finish:
            panel.submit("offline preview 怎么设置？")
            panel.wait("document.querySelector('.answer')?.textContent==='本机资料'")
            panel.click(".stop")
            finish.set()
            panel.wait("!!document.querySelector('.send') && !document.querySelector('.stop')")
            p.wait_for_timeout(250)
            panel.wait("document.querySelector('.answer')?.textContent==='本机资料'")
        calls += 1
        panel.click(".modes button:first-child")
        panel.submit("恒星图谱")
        panel.wait("!!document.querySelector('.msg-reply[data-kind=local] .hit mark')")
        assert http.calls.count("/v1/chat/completions") == calls + 1
        panel.reset()
        panel.click(".shortcuts button:last-child")
        panel.wait("document.querySelector('.msg-reply button')?.textContent==='打开整理预览'")
        panel.click(".msg-reply button")
        expect(p.locator("[name=question]")).to_have_value("整理收藏夹")
        expect(p.locator(".diff")).to_be_visible()
        assert p.url.endswith("#assistant")
        p.evaluate("location.hash='assistant?q=offline%20preview'")
        expect(p.locator(".turn .quote")).to_contain_text("Enable offline preview")
        button(p.locator(".turn"), "离线阅读").click()
        expect(p.locator(".reader")).to_contain_text("恒星图谱")
        p.keyboard.press("Escape")
        button(p, "本地搜索").click()
        p.locator("textarea[name=question]").fill("恒星图谱")
        button(p, "发送").click()
        expect(p.locator(".turn:last-child .hit mark")).to_have_text("恒星图谱")
        button(p.locator(".turn:last-child"), "离线阅读").click()
        expect(p.locator(".reader")).to_contain_text("恒星图谱")
        p.keyboard.press("Escape")
        if name == "chrome":
            p.set_viewport_size(dict(width=1440, height=900))
            p.locator("[data-choice=warm]").click()
            expect(p.locator("html")).to_have_attribute("data-theme", "warm")
            p.mouse.move(1400, 10)
            p.wait_for_timeout(400)
            p.screenshot(path=OUT / "assistant-1440-warm-chat.png")
        with ctx.expect_page() as opened:
            p.locator(".turn .quote").click()
        opened.value.wait_for_load_state()
        assert w.evaluate("""async () => (await chrome.tabs.query({})).some(
            tab => tab.url?.includes('/doc/actual#:~:text=Enable'))""")
        opened.value.close()
        assert not panel.errors, panel.errors
        assert not errors, errors
        print(
            name,
            "Alt+K, real SIDE_PANEL save, tips, layout, local search, offline, progressive SSE, quote, stop, handoff and expand OK",
            flush=True,
        )


if __name__ == "__main__":
    for name in sys.argv[1:] or ["chrome", "msedge"]:
        run(name)
