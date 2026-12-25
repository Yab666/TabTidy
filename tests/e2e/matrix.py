"""Render both target sizes, four themes, keyboard focus and narrow/English layouts."""

from fixture import OUT, browser, server
from smoke import button, nav, card, check_layout, model, stream_answer
from playwright.sync_api import sync_playwright, expect
from html import escape
import sys


# Original reading samples, served only inside an isolated browser. The extension
# captures the DOM, indexes the articles and verifies quoted passages itself.
ARTICLES = [
    ("夜空观测手册 · 选址与月相", "field", "挑选避开月光和城市灯光的拍摄地点。",
     "银河拍摄前先查看月升和月落时间。晴朗无月的夜晚，选择视野开阔、远离路灯的观测地点。"
     "白天提前勘察路线，记下山脊轮廓与银河中心升起的方位。", "旅行, 观星"),
    ("镜头笔记 · 暗光对焦", "lens", "用一颗亮星检查焦点，放大回看画面边缘。",
     "夜间很难依靠自动对焦。银河拍摄时切换到手动对焦，放大取景画面，使亮星缩成最小的光点。"
     "锁定焦点后再构图，更换镜头后记得重新检查。", "摄影, 镜头"),
    ("星野摄影 · 长曝光入门", "night", "用三脚架和快门线减少长曝光时的抖动。",
     "银河拍摄需要避开城市光污染。用三脚架固定相机，关闭防抖，设置两秒延时快门。"
     "先试拍一张，放大检查星点。如果星星拖出短线，就缩短曝光时间。", "摄影, 长曝光"),
    ("山野日记 · 取景与构图", "trail", "在日落前找好前景，给夜空留出足够空间。",
     "银河拍摄可以从一棵树或一道山脊开始。日落前先拍下蓝调时刻的前景，记住相机的位置和朝向。"
     "天黑后观察银河与山脊的夹角，调整画面的留白。", "旅行, 构图"),
]


def article_response(body):
    return lambda route: route.fulfill(status=200, content_type="text/html; charset=utf-8", body=body)


def photo_notes(ctx, p, worker):
    parent = worker.evaluate("""async () => {
        const bar=(await chrome.bookmarks.getTree())[0].children[0]
        return (await chrome.bookmarks.create({parentId:bar.id,title:'旅行摄影'})).id
    }""")
    pages = []
    for title, host, summary, text, _ in ARTICLES:
        url = "https://" + host + ".example.org/notes"
        html = ('<!doctype html><meta charset=utf-8><title>' + escape(title) +
                '</title><meta name="description" content="' + escape(summary) + '">' +
                '<article><h1>' + escape(title) + '</h1><p>' + escape(text) + '</p></article>')
        ctx.route(url, article_response(html))
        worker.evaluate("row => chrome.bookmarks.create(row)", {"title": title, "url": url, "parentId": parent})
        article = ctx.new_page()
        article.goto(url)
        expect(card(p, title).locator('[aria-label="离线阅读"]')).to_be_attached(timeout=12000)
        pages.append(article)
    return pages


def edit_card(p, title, tags, summary):
    item = card(p, title)
    item.hover()
    button(item, "编辑收藏 " + title).click()
    dialog = p.locator("dialog")
    dialog.locator("[name=tags]").fill(tags)
    dialog.locator("[name=summary]").fill(summary)
    button(dialog, "保存").click()
    expect(item.locator(".item-summary")).to_have_text(summary)
    expect(item.locator(".tags")).to_be_visible()


def annotate(p):
    for title in ["React 中文文档", "Figma Community", "GitHub", "MDN Web Docs", "Ollama"]:
        item = card(p, title)
        item.hover()
        button(item, "置顶 " + title).click()
        expect(button(item, "取消置顶 " + title)).to_be_attached()
    expect(p.locator(".dock-item")).to_have_count(5)
    for title, tags, summary in [
        ("轻松去除背景", "图片, 设计", "去掉图片背景，导出透明的 PNG 文件。"),
        ("CSS-Tricks", "前端, CSS", "用实例学习网页布局与动画。"),
        ("Unsplash", "摄影, 设计", "查找可用于项目的高清图片。"),
        ("Hugging Face", "模型, 开发", "开源模型、数据集与在线演示。"),
        ("Ollama", "本地模型", "在电脑上运行大语言模型。"),
        ("The Verge", "科技, 阅读", "科技产品报道与深度文章。"),
    ]:
        edit_card(p, title, tags, summary)
    p.locator(".library").evaluate("el=>el.scrollTo(0,0)")
    if p.locator(".toast").count():
        p.locator(".toast button.icon").click()
    p.locator(".collection-line .filter", has_text="设计").first.click()
    expect(p.locator(".bookmark")).to_have_count(2)
    p.locator("[name=filter]").select_option("hasText")
    expect(p.locator(".bookmark")).to_have_count(0)
    p.locator(".collection-line .filter").first.click()
    expect(p.locator("[name=filter]")).to_have_value("hasText")
    expect(p.locator(".bookmark")).to_have_count(0)
    p.locator(".nav-home a").click()
    expect(p.locator(".dock-item")).to_have_count(5)


def assistant_matrix(p, name):
    for width, height in [(1440, 900), (1280, 720)]:
        p.set_viewport_size(dict(width=width, height=height))
        for theme in ["light", "graphite", "navy", "warm"]:
            p.locator("[data-choice=" + theme + "]").click()
            expect(p.locator("html")).to_have_attribute("data-theme", theme)

            def review(state, save):
                p.mouse.move(width - 4, 4)
                check_layout(p, name + "-" + state, shot=False)
                assert p.evaluate("""() => {
                    const style=getComputedStyle(document.activeElement)
                    return style.outlineStyle==='none' || (parseFloat(style.outlineWidth)<=2 &&
                        !style.outlineColor.includes('255, 255, 255'))
                }""")
                if name == "chrome" and save:
                    view = "about" if state == "star" else "assistant"
                    p.screenshot(path=OUT / f"{view}-{width}-{theme}-{state}.png")

            nav(p, "AI 助手")
            expect(p.locator(".chat-composer")).to_be_visible()
            expect(p.locator(".assistant .hit, .turn, .setup-note")).to_have_count(0)
            expect(p.locator(".top-search")).to_be_hidden()
            p.locator("[name=question]").focus()
            review("idle", (width == 1440 and theme in ["graphite", "light"]) or
                   (width == 1280 and theme == "navy"))
            button(p, "整理分类").click()
            expect(p.locator(".assistant-chips button")).to_have_count(3)
            review("organize", width == 1440 and theme == "graphite")
            button(p, "补全信息").click()
            expect(p.locator(".task-card h2")).to_contain_text("当前范围：")
            review("enrich", False)
            p.locator(".version").click()
            expect(p.locator(".settings nav a")).to_have_text(["外观", "自动提示", "模型", "MCP 接入", "备份导出", "关于"])
            expect(p.locator(".about-links a")).to_have_text(["点个 Star", "更新日志", "问题反馈"])
            review("star", width == 1440 and theme in ["graphite", "light"])
    p.locator(".nav-home a").click()
    print(name, "assistant and about, 2 resolutions × 4 themes OK", flush=True)


def matrix(p, w, name):
    annotate(p)
    assistant_matrix(p, name)
    metrics = p.evaluate("""() => {
        const size = s=>parseFloat(getComputedStyle(document.querySelector(s)).fontSize)
        return ['.item-name a','.domain','.item-summary','.dock-item','.bookmark .tag'].map(size)
    }""")
    title, domain, summary, dock, tag = metrics
    assert title > domain == summary == dock > tag >= 12, metrics
    for width, height in [(1440, 900), (1280, 720)]:
        p.set_viewport_size(dict(width=width, height=height))
        for theme in ["light", "graphite", "navy", "warm"]:
            theme_button = p.locator("[data-choice=" + theme + "]")
            theme_button.click()
            expect(p.locator("html")).to_have_attribute("data-theme", theme)
            focus = theme_button.evaluate(
                'b=>[b.matches(":focus-visible"),getComputedStyle(b).outlineWidth,getComputedStyle(b).outlineColor,getComputedStyle(b).outlineStyle]'
            )
            assert (
                focus[3] == "none"
                or focus[1] == "0px"
                or (focus[0] and focus[1] == "2px" and "255, 255, 255" not in focus[2])
            ), focus
            p.mouse.move(width - 5, 7)
            geometry = check_layout(p, name + "-" + str(width) + "-" + theme)
            assert geometry["theme"] == theme
            contrast = p.evaluate("""() => {
                const style=getComputedStyle(document.documentElement)
                const n=name=>style.getPropertyValue('--'+name).trim()
                const l=color=>(color.length===4?color.slice(1).split('').map(c=>c+c).join(''):color.slice(1)).match(/../g).reduce((sum,v,i)=>{
                   let a=parseInt(v,16)/255; return sum+[.2126,.7152,.0722][i]*(a<=.04045?a/12.92:((a+.055)/1.055)**2.4)
                },0)
                const ratio=(x,y)=>(.05+Math.max(l(n(x)),l(n(y))))/(.05+Math.min(l(n(x)),l(n(y))))
                const layers=['.rail','.top-search','.bookmark'].map(s=>getComputedStyle(document.querySelector(s)).backdropFilter)
                if(!layers.every(l=>l.includes('blur(28px)')&&l.includes('saturate(1.8)')))throw Error(layers)
                return Math.min(ratio('ink','canvas'),ratio('muted','light'),ratio('accent','on-accent'),ratio('muted','solid'))
            }""")
            assert contrast >= 4.5, (theme, contrast)
            print(
                name,
                geometry["size"],
                theme,
                "center delta",
                geometry["centerDelta"],
                "px, minimum sampled token contrast",
                round(contrast, 2),
                flush=True,
            )
    p.locator("[data-choice=light]").click()
    button(p, "列表").click()
    expect(p.locator(".bookmarks.list")).to_be_visible()
    check_layout(p, name + "-list")
    first = p.locator(".bookmarks.list .bookmark").first
    first.hover()
    assert first.locator(".item-footer").evaluate("el=>getComputedStyle(el).opacity") == "1"
    first.locator(".item-footer button.icon").last.click()
    expect(p.locator(".details")).to_be_visible()
    p.keyboard.press("Escape")
    button(p, "卡片").click()
    p.keyboard.press("Tab")
    assert p.evaluate('document.activeElement.matches(":focus-visible")')
    for key in ["Control+k", "Meta+k", "Alt+k"]:
        p.keyboard.press(key)
        expect(p.locator(".spotlight input")).to_be_focused()
        assert not p.locator(".spotlight .sheet-head button").count(), "Invisible focus target"
        p.keyboard.press("Escape")
        expect(p.locator("dialog")).to_have_count(0)
    nav(p, "设置")
    button(p, "纯净素底").click()
    expect(button(p, "纯净素底")).to_have_attribute("aria-pressed", "true")
    check_layout(p, name + "-plain")
    button(p, "柔和光影").click()
    p.locator("[name=locale]").select_option("en")
    p.locator(".nav-home a").click()
    expect(p.locator("h1")).to_have_text("All Bookmarks")
    long = "Build · Browser platform resources & development guide / " + ("TabTidy " * 12)
    w.evaluate(
        """async title => {const first=(await chrome.bookmarks.getTree())[0].children[0];
        const parent=await chrome.bookmarks.create({parentId:first.id,title})
        await chrome.bookmarks.create({parentId:parent.id,title,url:'https://docs.example.test/'+('section/'.repeat(28))})}""",
        long,
    )
    p.locator(".tree-row", has_text="Build · Browser").locator("a").click()
    expect(p.locator("h1")).to_contain_text("Build · Browser")
    check_layout(p, name + "-long")
    for width in [1420, 1350, 1270, 1170, 1120, 1024, 961, 950, 852, 768, 691, 390]:
        p.set_viewport_size(dict(width=width, height=780))
        check_layout(p, name + "-narrow-" + str(width), shot=width == 390)
    for route, selector in [
        ("library", ".bookmarks"),
        ("assistant", ".assistant"),
        ("health", ".health"),
        ("tabs", "select[name=window]"),
        ("settings/data", ".cloud-settings"),
        ("settings/ai", "[name=provider]"),
        ("settings/mcp", ".mcp-config"),
        ("settings/about", ".about-card"),
    ]:
        p.evaluate("r=>location.hash=r", route)
        p.wait_for_selector(selector)
        check_layout(p, name + "-narrow-" + route.replace("/", "-"), shot=False)
    expect(p.locator(".settings-section input, .settings-section details")).to_have_count(0)
    links = p.locator(".about-links a")
    expect(links).to_have_count(3)
    expect(links).to_have_text(["Star on GitHub", "Releases", "Issues"])
    repo = "https://github.com/Yab666/TabTidy"
    expect(p.locator("a.btn.about-star")).to_have_attribute("href", repo)
    for index, suffix in enumerate(["", "/releases", "/issues"]):
        expect(links.nth(index)).to_have_attribute("href", repo + suffix)
        expect(links.nth(index)).to_have_attribute("target", "_blank")
        expect(links.nth(index)).to_have_attribute("rel", "noreferrer")
    print(name, "tag filter, list, shortcuts, plain background, English, narrow screens OK", flush=True)


def gallery(ctx, p, base, http, name):
    p.set_viewport_size(dict(width=1440, height=900))
    annotate(p)
    photos = photo_notes(ctx, p, p)
    p.bring_to_front()
    for title, _, summary, _, tags in ARTICLES:
        edit_card(p, title, tags, summary)
    resources = [
        ("可变字体入门", "https://fonts.google.com/knowledge", "设计, 字体", "从字重到字宽，认识可变字体的几种用法。", "产品设计"),
        ("Web 开发与性能指南", "https://web.dev/learn/", "开发, 性能", "用图片压缩和延迟加载缩短页面的等待时间。", "开发文档"),
        ("界面设计规范", "https://developer.apple.com/design/human-interface-guidelines/", "设计, 交互", "查看不同设备上的导航、布局与交互规范。", "产品设计"),
        ("国家地理 · 摄影作品", "https://www.nationalgeographic.com/photography/", "摄影, 旅行", "从世界各地的自然与人文影像中寻找拍摄灵感。", "稍后阅读"),
    ]
    for title, url, tags, summary, folder in resources:
        p.evaluate("""async ([title,url,folder]) => {
          const [parent]=await chrome.bookmarks.search({title:folder})
          await chrome.bookmarks.create({parentId:parent.id,title,url})
        }""", [title, url, folder])
        edit_card(p, title, tags, summary)
    if p.locator(".toast").count():
        p.locator(".toast .icon").click()
    # Use genuine bookmark opens. For equal visit counts the newer article wins.
    titles = p.locator(".bookmarks .item-name a")
    expect(p.locator("[name=sort]")).to_have_value("recent")
    expect(titles.first).to_have_text(resources[-1][0])
    p.locator("[name=sort]").select_option("visits")
    for article in [ARTICLES[2], ARTICLES[3], ARTICLES[2]]:
        with ctx.expect_page() as opened:
            card(p, article[0]).locator(".item-name a").click()
        opened.value.close()
        p.bring_to_front()
        expect(titles.first).to_have_text(article[0])
    p.locator("[name=filter]").select_option("hasText")
    expect(titles).to_have_count(4)
    p.locator(".collection-line .filter", has_text="摄影").first.click()
    expect(titles).to_have_count(2)
    expect(p.locator("[name=sort]")).to_have_value("visits")
    expect(p.locator("[name=filter]")).to_have_value("hasText")
    p.locator(".nav-home a").click()
    expect(p.locator("[name=sort]")).to_have_value("recent")
    expect(titles.first).to_have_text(resources[-1][0])
    p.locator(".library").evaluate("el => el.scrollTo(0,0)")

    def capture(label):
        p.mouse.move(p.viewport_size["width"] - 4, 4)
        check_layout(p, label, shot=False)
        assert p.evaluate("""() => {
          const style = getComputedStyle(document.activeElement)
          return style.outlineStyle === 'none' || (parseFloat(style.outlineWidth) <= 2 &&
            !style.outlineColor.includes('255, 255, 255'))
        }""")
        if name == "chrome" and label:
            p.screenshot(path=OUT / (label + ".png"))

    for section, route, selector in [
        ("library", "library", ".cache-coverage"),
        ("tabs", "tabs", ".tab-options"),
        ("mcp", "settings/mcp", ".mcp-config"),
    ]:
        p.evaluate("path => location.hash = path", route)
        expect(p.locator(selector)).to_be_visible()
        if section == "tabs":
            expect(p.locator(".tab-row")).to_have_count(len(photos))
            p.locator(".tab-row input").nth(1).check()
            p.locator(".tab-row input").nth(2).check()
        if section == "mcp":
            expect(button(p, "绑定自动同步文件")).to_be_visible()
        for width, height in [(1440, 900), (1280, 720)]:
            p.set_viewport_size(dict(width=width, height=height))
            for tone in ["light", "navy", "graphite", "warm"]:
                p.locator(f"[data-choice={tone}]").click()
                expect(p.locator("html")).to_have_attribute("data-theme", tone)
                label = {
                    ("library", 1440, "light"): "showcase-library-light",
                    ("library", 1440, "navy"): "showcase-library-navy",
                    ("library", 1280, "warm"): "qa-library-1280-warm",
                    ("tabs", 1440, "graphite"): "qa-tabs-1440-graphite",
                    ("mcp", 1440, "light"): "qa-mcp-1440-light",
                }.get((section, width, tone))
                capture(label)
    p.set_viewport_size(dict(width=1440, height=900))
    p.locator("[data-choice=light]").click()
    p.locator(".nav-home a").click()
    expect(p.locator(".cache-coverage")).to_be_visible()
    p.keyboard.press("Alt+k")
    p.locator(".spotlight input").fill("银河拍摄")
    expect(p.locator(".spotlight .hit mark", has_text="银河拍摄")).to_have_count(len(ARTICLES))
    capture("showcase-spotlight-search")
    p.keyboard.press("Escape")
    model(p, base)
    p.locator("[name=model]").fill("本地问答")
    button(p, "保存").click()
    expect(p.locator(".settings-section [role=status]")).to_have_text("已保存")
    nav(p, "AI 助手")
    p.locator("[data-choice=graphite]").click()
    parent = p.evaluate("async () => (await chrome.bookmarks.search({title:'旅行摄影'}))[0].id")
    p.locator("[name=scope]").select_option(parent)
    first = "先看月相，再选机位。"
    rest = ("尽量挑晴朗无月的夜晚，在天黑前找到视野开阔、远离路灯的地方。\n\n"
            "架好三脚架，切换到手动对焦，放大一颗亮星，直到它缩成最小的光点。"
            "用两秒延时快门试拍，放大检查星点。如果出现拖线，就缩短曝光时间。")
    quotes = ("银河拍摄前先查看月升和月落时间。", "放大取景画面，使亮星缩成最小的光点。",
              "用三脚架固定相机，关闭防抖，设置两秒延时快门。")
    with stream_answer(http, first, rest, quotes) as finish:
        p.locator("[name=question]").fill("第一次尝试银河拍摄，怎么选地点、对焦和控制曝光？")
        button(p, "发送").click()
        expect(p.locator(".turn .answer")).to_have_text(first)
        finish.set()
        expect(p.locator(".turn .quote")).to_have_count(len(quotes))
        expect(p.locator(".turn .answer")).to_have_text(first + rest)
        capture("showcase-assistant-chat")
    # Return real HTTP 200 responses with changed content to the extension's
    # fetch and drift detector. Keep one healthy article and one HTTP 404.
    for host, title in [("field", "域名出售"), ("lens", "域名已过期")]:
        p.route("https://" + host + ".example.org/notes", article_response(
            "<title>" + title + "</title><main>This domain is for sale. Buy this domain.</main>"))
    p.route("https://trail.example.org/notes", lambda r: r.fulfill(status=404, body="Not found"))
    p.locator("[data-choice=light]").click()
    nav(p, "清理")
    p.locator("[name=scope]").select_option(parent)
    p.locator('[href="#health/dead"]').click()
    button(p, "开始检测").click()
    expect(p.locator(".health [role=status]")).to_contain_text("4 / 4", timeout=18000)
    expect(p.locator("[data-status=drift]")).to_have_count(2)
    expect(p.locator("[data-status=dead]")).to_have_count(1)
    capture("showcase-drift-health")
    print(name, "library, tabs and MCP × 4 themes × 2 sizes, full-text search, 3 verified quotes and drift screenshots OK", flush=True)


def run(name):
    with sync_playwright() as pw, browser(pw, name) as (ctx, p, w, errors):
        try:
            matrix(p, w, name)
            assert not errors, errors
        except Exception:
            p.screenshot(path=OUT / ("v010-" + name + "-matrix-failure.png"))
            print("Browser errors", errors, "page", p.locator("body").inner_text()[:250], flush=True)
            raise
    with sync_playwright() as pw, server() as (base, http), browser(pw, name) as (ctx, p, w, errors):
        try:
            gallery(ctx, p, base, http, name)
            assert not errors, errors
        except Exception:
            p.screenshot(path=OUT / ("v010-" + name + "-gallery-failure.png"))
            print("Browser errors", errors, "page", p.locator("body").inner_text()[-540:], flush=True)
            raise


if __name__ == "__main__":
    for name in sys.argv[1:] or ["chrome", "msedge"]:
        run(name)
