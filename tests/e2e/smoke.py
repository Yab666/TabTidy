"""Run after npm run package with Python Playwright and installed desktop browsers."""

from contextlib import contextmanager
from functools import partial
from threading import Event
from fixture import DIST, OUT, Handler, browser, server
from playwright.sync_api import sync_playwright, expect
import json
import sys

sys.stdout.reconfigure(encoding="utf-8")


def button(root, text):
    return root.get_by_role("button", name=text, exact=True)


def nav(page, name):
    page.locator(".rail").get_by_role("link", name=name, exact=True).click()


def card(page, title):
    return page.locator(".bookmark").filter(has=page.locator(".item-name > a", has_text=title))


@contextmanager
def stream_answer(http, first="本机资料", rest="提到了预览设置。", quotes=("Enable offline preview settings for the reader",)):
    """Keep the socket open until the real UI displays the first chunk."""
    release = Event()
    original = http.RequestHandlerClass
    requests = []

    class Stream(Handler):
        def do_POST(self):
            if self.path != "/v1/chat/completions":
                return super().do_POST()
            payload = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            requests.append(payload.get("stream"))
            http.calls.append(self.path)
            docs = json.loads(payload["messages"][1]["content"])["documents"]
            hits = []
            for text in quotes:
                doc = next((d for d in docs if text in (d.get("text") or "") or text in d.get("excerpts", [])), None)
                if doc:
                    hits.append(dict(id=doc["id"], quote=text))
            self.send_response(200)
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Content-Type", "text/event-stream; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.end_headers()

            def delta(value):
                row = {"choices": [{"delta": {"content": value}}]}
                self.wfile.write(("data: " + json.dumps(row, ensure_ascii=False) + "\r\n\r\n").encode())
                self.wfile.flush()

            try:
                delta('\x60\x60\x60json\n{"ans')
                delta('wer":' + json.dumps(first, ensure_ascii=False)[:-1])
                if not release.wait(12):
                    return
                delta(json.dumps(rest, ensure_ascii=False)[1:] + ',"hits":')
                delta(json.dumps(hits, ensure_ascii=False) + '}\n\x60\x60\x60')
                self.wfile.write(b"data: [DONE]\n\n")
                self.wfile.flush()
            except (ConnectionAbortedError, ConnectionResetError, BrokenPipeError):
                pass  # Stop cancels the in-flight response.

    http.RequestHandlerClass = partial(Stream, directory=str(DIST))
    try:
        yield release
        assert requests == [True], requests
    finally:
        release.set()
        http.RequestHandlerClass = original


WATCH_ANSWERS = """(() => {
    window.answerFrames = []
    const watch = new MutationObserver(() => {
        const msg = document.querySelector('.msg-reply[data-kind=ai]:last-child')
        if (msg) window.answerFrames.push(msg.textContent)
    })
    watch.observe(document.body, {subtree:true, childList:true, characterData:true})
    window.finishWatching = () => {
        watch.disconnect()
        return window.answerFrames
    }
})()"""


def check_stream_frames(frames):
    assert "本机资料" in frames, frames
    assert all(token not in text for text in frames for token in ('{', '"answer"', '"hits"', '\x60\x60\x60')), frames


def check_layout(page, name, shot=True):
    page.wait_for_timeout(320)
    metrics = page.evaluate("""() => {
      const check = 'html,body,#root,.workspace,main,.top,.page,.tree,.top-actions,.bookmarks,.toolbar,.sheet,.rail,.selection,.form,.segmented,.rows,.panel,.panel-tools,.settings-section,.health-row,.change-group,.chat-dock,.chat-tools,.chat-stage,.assistant-task,.assistant-chips,.msg-reply,.about-links,.collection-line,.collection-controls,.cache-coverage,.tab-options,.mcp-status,.inline-actions'
      const overflow = [...document.querySelectorAll(check)].filter(n=>n.clientWidth && n.scrollWidth>n.clientWidth+1)
        .map(n=>[n.tagName,n.className,n.scrollWidth,n.clientWidth])
      const top = [...document.querySelectorAll('.headline,.top-search,.top-actions > button,.top-actions > a,.top-actions > .layout')]
        .map(n=>n.getBoundingClientRect()).filter(r=>r.width>0)
      const mid = top.map(r=>r.y+r.height/2)
      for(let i=1;i<top.length;i++) {
        if(top[i-1].right>top[i].left+.5) overflow.push(['header overlap',i,top[i-1].right-top[i].left])
      }
      return {overflow,centerDelta:mid.length ? Math.max(...mid)-Math.min(...mid) : 0,
        size:[innerWidth,innerHeight],theme:document.documentElement.dataset.theme,
        focus:getComputedStyle(document.activeElement).outlineWidth}
    }""")
    if shot:
        page.screenshot(path=OUT / ("v010-" + name + ".png"))
    assert not metrics["overflow"] and metrics["centerDelta"] < 1.1, (name, metrics)
    return metrics


def native(ctx, p, w, channel):
    expect(p.locator("[data-bookmark]")).to_have_count(17, timeout=6000) if channel == "chrome" else expect(
        card(p, "Vite 指南")
    ).to_be_visible()
    expect(p.locator(".tree-row", has_text="开发文档")).to_contain_text("5")
    expect(card(p, "PDF 手册")).to_be_visible()
    assert w.evaluate("chrome.contextMenus.onClicked.hasListeners()")
    assert w.evaluate('chrome.alarms.get("tabtidy-check-releases")')["periodInMinutes"] == 1440
    ext = w.evaluate("""async () => {
      const roots=(await chrome.bookmarks.getTree())[0].children;
      const bar=roots.find(f=>f.folderType==='bookmarks-bar')||roots[0];
      const folder=await chrome.bookmarks.create({parentId:bar.id,title:'外部文件夹'});
      const b=await chrome.bookmarks.create({parentId:folder.id,title:'外部收藏',url:'https://changes.example/'});
      return {folder:folder.id,book:b.id,bar:bar.id};
    }""")
    expect(card(p, "外部收藏")).to_be_visible()
    w.evaluate("id=>chrome.bookmarks.update(id,{title:'浏览器改名'})", ext["book"])
    expect(card(p, "浏览器改名")).to_be_visible()
    w.evaluate("arg=>chrome.bookmarks.move(arg.book,{parentId:arg.bar})", ext)
    expect(p.locator(".tree-row", has_text="外部文件夹")).to_contain_text("0")
    w.evaluate("id=>chrome.bookmarks.remove(id)", ext["book"])
    expect(card(p, "浏览器改名")).to_have_count(0)
    p.locator(".nav-home button").click()
    dialog = p.locator("dialog[open]")
    dialog.locator("[name=folderName]").fill("工作台创建")
    button(dialog, "保存").click()
    row = p.locator(".tree-row", has_text="工作台创建")
    expect(row).to_be_visible()
    row.hover()
    row.locator(".tree-menu").click()
    p.locator(".menu:popover-open").get_by_text("重命名", exact=True).click()
    dialog.locator("[name=folderName]").fill("工作台改名")
    button(dialog, "保存").click()
    expect(p.locator(".tree-row", has_text="工作台改名")).to_be_visible()
    folder = w.evaluate("async()=> (await chrome.bookmarks.search({title:'工作台改名'}))[0].id")
    p.locator(".top-actions .add").click()
    dialog.locator("[name=url]").fill("https://example.test/wrote")
    dialog.locator("[name=title]").fill("工作台新增")
    dialog.locator("[name=tags]").fill("学习, 资料")
    dialog.locator("[name=folder]").select_option(folder)
    button(dialog, "保存").click()
    added = card(p, "工作台新增")
    expect(added).to_be_visible()
    item = w.evaluate("async()=> (await chrome.bookmarks.search({title:'工作台新增'}))[0]")
    assert item["parentId"] == folder
    added.hover()
    button(added, "编辑收藏 工作台新增").click()
    dialog.locator("[name=title]").fill("工作台编辑")
    dialog.locator("[name=folder]").select_option(ext["folder"])
    button(dialog, "保存").click()
    edited = card(p, "工作台编辑")
    expect(edited).to_be_visible()
    assert w.evaluate("async id=>(await chrome.bookmarks.get(id))[0].parentId", item["id"]) == ext["folder"]
    edited.drag_to(p.locator(".tree-row", has_text="工作台改名"))
    expect(p.locator(".tree-row", has_text="工作台改名")).to_contain_text("1")
    assert w.evaluate("async id=>(await chrome.bookmarks.get(id))[0].parentId", item["id"]) == folder
    edited.hover()
    button(edited, "删除 工作台编辑").click()
    button(dialog, "删除").click()
    expect(edited).to_have_count(0)
    assert w.evaluate("chrome.bookmarks.search({title:'工作台编辑'})") == []
    row = p.locator(".tree-row", has_text="工作台改名")
    row.hover()
    row.locator(".tree-menu").click()
    button(p.locator(".menu:popover-open"), "删除").click()
    button(dialog, "删除").click()
    expect(row).to_have_count(0)
    assert w.evaluate("chrome.bookmarks.search({title:'工作台改名'})") == []
    w.evaluate("id=>chrome.bookmarks.removeTree(id)", ext["folder"])
    print(channel, "native tree, folder CRUD, move, drag and delete OK", flush=True)


def model(p, base, ollama=False):
    nav(p, "设置")
    p.locator('.settings a[href="#settings/ai"]').click()
    p.locator("[name=provider]").select_option("ollama" if ollama else "openai")
    p.locator("[name=baseUrl]").fill(base if ollama else base + "/v1")
    if not ollama:
        p.locator("[name=apiKey]").fill("fixture")
    button(p, "拉取模型列表").click()
    expect(p.locator("[name=model]")).to_have_value("test-ollama" if ollama else "test-driver")
    button(p, "测试连接").click()
    expect(p.locator(".settings-section [role=status]")).to_have_text("模型已响应")
    button(p, "保存").click()
    expect(p.locator(".settings-section [role=status]")).to_have_text("已保存")


def ai_flow(p, w, base, http, channel):
    nav(p, "AI 助手")
    question = p.locator("textarea[name=question]")
    expect(question).to_be_visible()
    expect(p.locator(".top-search")).to_be_hidden()
    expect(p.locator(".assistant .hit, .setup-note")).to_have_count(0)
    expect(p.locator(".assistant-chips button")).to_have_count(3)
    button(p, "最近收藏").click()
    expect(p.locator(".turn .hit")).to_have_count(6)
    button(p, "查看更多").click()
    expect(p.locator(".turn .hit")).to_have_count(12)
    button(p, "新对话").click()
    question.fill("React")
    question.press("Shift+Enter")
    expect(question).to_have_value("React\n")
    question.evaluate("""q => q.dispatchEvent(new KeyboardEvent('keydown', {
        key:'Enter', isComposing:true, bubbles:true
    }))""")
    expect(p.locator(".turn")).to_have_count(0)
    question.press("Enter")
    expect(p.locator(".turn .hit mark").first).to_have_text("React")
    p.locator("[name=scope]").select_option("@bar")
    expect(p.locator(".turn")).to_have_count(0)
    question.fill("React 怎么用？")
    question.press("Enter")
    expect(p.locator(".msg-reply a")).to_have_text("配置模型后可直接提问")
    expect(p.locator(".turn .hit")).to_have_count(0)
    p.evaluate("location.hash='assistant?q=Vite'")
    expect(p.locator(".turn .hit").first).to_contain_text("Vite 指南")
    button(p, "整理分类").click()
    expect(button(p, "预览整理方案")).to_be_disabled()
    expect(p.locator(".assistant .hit")).to_have_count(0)
    button(p, "整理未分类").click()
    expect(p.locator("[name=scope]")).to_have_value("@bar")
    button(p, "补全信息").click()
    expect(p.locator(".task-card h2")).to_contain_text("当前范围：")
    expect(p.locator(".task-card .primary")).to_be_disabled()
    assert not http.calls
    model(p, base)
    nav(p, "AI 助手")
    expect(p.locator(".top-actions a")).to_have_text("test-driver")
    before = http.calls.count("/v1/chat/completions")
    p.evaluate("location.hash='assistant?q=React'")
    expect(p.locator(".turn .answer")).to_have_text("本机资料提到了预览设置。")
    assert http.calls.count("/v1/chat/completions") == before + 1
    button(p, "本地搜索").click()
    question.fill("Vite")
    button(p, "发送").click()
    expect(p.locator(".turn .hit mark").first).to_have_text("Vite")
    assert http.calls.count("/v1/chat/completions") == before + 1
    button(p, "test-driver").click()
    endpoint = base + "/v1/chat/completions"
    held = []

    def intercept(route):
        if not held:
            held.append(route)
        else:
            route.fulfill(json={"choices": []})

    p.route(endpoint, intercept)
    question.fill("Vite")
    with p.expect_request(endpoint):
        question.press("Enter")
    button(p, "停止").click()
    expect(question).to_have_value("Vite")
    expect(p.locator(".turn")).to_have_count(2)
    assert held
    held[0].abort()
    question.press("Enter")
    expect(p.locator(".turn [role=alert]")).to_be_visible()
    p.unroute(endpoint, intercept)
    button(p, "改用本地搜索").click()
    expect(p.locator(".turn:last-child .hit mark").first).to_have_text("Vite")
    expect(button(p, "本地搜索")).to_have_attribute("aria-pressed", "true")
    button(p, "新对话").click()
    button(p, "test-driver").click()
    p.evaluate(WATCH_ANSWERS)
    with stream_answer(http) as finish:
        question.fill("React")
        question.press("Enter")
        expect(p.locator(".answer")).to_have_text("本机资料")
        expect(p.locator(".turn .panel-result, .turn small")).to_have_count(0)
        button(p, "停止").click()
        finish.set()
        expect(p.locator(".chat-tools .send")).to_be_visible()
        expect(question).to_have_value("")
        p.wait_for_timeout(250)
        expect(p.locator(".answer")).to_have_text("本机资料")
    check_stream_frames(p.evaluate("window.finishWatching()"))
    button(p, "补全信息").click()
    p.locator(".task-card button.primary").click()
    expect(p.locator("dialog h2")).to_have_text("补全信息")
    button(p.locator("dialog"), "取消").click()
    button(p, "整理分类").click()
    p.locator("[name=scope]").select_option("@bar")
    p.locator("[name=question]").fill("把首页归类到设计资料并改名")
    button(p, "预览整理方案").click()
    expect(p.locator(".step")).to_have_count(2)
    if p.locator(".toast").count():
        p.locator(".toast button.icon").click()
    check_layout(p, channel + "-plan")
    assert w.evaluate("chrome.bookmarks.search({title:'设计资料'})") == []
    p.locator(".step input").last.uncheck()
    assert p.locator(".step input:checked").count() == 1
    p.locator(".step input").last.check()
    p.locator(".diff button.primary").click()
    undo = p.locator(".assistant").get_by_role("button", name="一键撤销")
    expect(undo).to_be_visible()
    button(p, "问答").click()
    expect(undo).to_be_hidden()
    button(p, "整理分类").click()
    expect(undo).to_be_visible()
    after = w.evaluate("""async()=>{const [b]=await chrome.bookmarks.search({title:'设计教程'});
      return [b.title,(await chrome.bookmarks.get(b.parentId))[0].title]}""")
    assert after == ["设计教程", "设计资料"], after
    undo.click()
    expect(undo).to_have_count(0)
    assert len(w.evaluate("chrome.bookmarks.search({title:'首页'})")) == 1
    assert w.evaluate("chrome.bookmarks.search({title:'设计资料'})") == []
    assert "/v1/models" in http.calls and http.calls.count("/v1/chat/completions") >= 2
    model(p, base, True)
    assert "/api/tags" in http.calls and "/api/chat" in http.calls
    p.locator("[name=model]").fill("a-very-long-model-name-" * 10)
    button(p, "保存").click()
    expect(p.locator(".settings-section [role=status]")).to_have_text("已保存")
    nav(p, "AI 助手")
    p.wait_for_selector(".assistant")
    check_layout(p, channel + "-long-model", shot=False)
    print(channel, "OpenAI and Ollama HTTP, preview, checked steps, write and undo OK", flush=True)


def release(ctx, p, channel, worker=None):
    calls = []

    def serve(route):
        calls.append(route.request.url)
        url = "https://github.com/Yab666/TabTidy/releases/download/v0.2.0/tabtidy-v0.2.0-chromium.zip"
        data = {
            "tag_name": "v0.2.0",
            "body": "## 测试版本说明",
            "published_at": "2026-12-03T00:00:00Z",
            "assets": [{"name": "tabtidy-v0.2.0-chromium.zip", "browser_download_url": url}],
        }
        route.fulfill(status=200, content_type="application/json", body=json.dumps(data))

    ctx.route("https://api.github.com/repos/Yab666/TabTidy/releases/latest", serve)
    if worker:
        # Accelerate the real alarm in this disposable profile only.
        fire = "chrome.alarms.create('tabtidy-check-releases',{when:Date.now()+950,periodInMinutes:1440})"
        worker.evaluate(fire)
        expect(p.locator(".release-bar")).to_contain_text("v0.2.0", timeout=6000)
        assert len(calls) == 1
        worker.evaluate(fire)
        p.wait_for_timeout(1750)
        assert len(calls) == 1, "A same-day alarm should reuse the cached release"
    p.locator(".version").click()
    with p.expect_request("https://api.github.com/repos/Yab666/TabTidy/releases/latest"):
        button(p, "检查更新").click()
    expect(p.locator(".release-bar")).to_contain_text("v0.2.0")
    assert calls
    expect(p.locator(".update-dot")).to_be_visible()
    p.locator(".nav-home a").click()
    expect(p.locator(".release-bar")).to_contain_text("测试版本说明")
    assert p.locator(".release-bar a.primary").get_attribute("href").endswith("tabtidy-v0.2.0-chromium.zip")
    if p.locator(".toast").count():
        p.locator(".toast button.icon").click()
    check_layout(p, channel + "-release")
    button(p, "关闭更新提醒").click()
    expect(p.locator(".release-bar")).to_have_count(0)
    p.reload()
    expect(p.locator(".update-dot")).to_be_visible()
    expect(p.locator(".release-bar")).to_have_count(0)
    print(channel, "GitHub test response, notification, ZIP and dismissal OK", flush=True)


def run(channel):
    with sync_playwright() as pw, server() as (base, http), browser(pw, channel) as (ctx, p, w, errors):
        try:
            native(ctx, p, w, channel)
            ai_flow(p, w, base, http, channel)
            release(ctx, p, channel, w)
            assert not errors, errors
        except Exception:
            p.screenshot(path=OUT / ("v010-" + channel + "-failure.png"))
            print(
                "Page state:", p.locator("body").inner_text()[:500], "browser errors:", errors[:3], flush=True
            )
            raise


if __name__ == "__main__":
    for name in sys.argv[1:] or ["chrome", "msedge"]:
        run(name)
