"""Use a plain web page without an extension API to check local-only mode."""

from fixture import OUT, server
from smoke import button, nav, card, check_layout, release
from playwright.sync_api import sync_playwright, expect
import sys


def preview(ctx, p, base, http, name):
    p.goto(base)
    expect(p.locator(".preview-hint")).to_contain_text("网页预览模式")
    expect(p.locator(".bookmark")).to_have_count(0)
    assert not p.evaluate("!!window.chrome?.bookmarks")
    check_layout(p, name + "-preview")
    p.locator(".nav-home button").click()
    dialog = p.locator("dialog[open]")
    dialog.locator("input[name=folderName]").fill("本地收藏")
    button(dialog, "保存").click()
    p.locator(".tree-row", has_text="本地收藏").locator("a").click()
    p.locator(".top-actions .add").click()
    dialog.locator("[name=url]").fill("https://example.org/local")
    dialog.locator("[name=title]").fill("手工保存")
    dialog.locator("[name=tags]").fill("本地, 资料")
    button(dialog, "保存").click()
    expect(card(p, "手工保存")).to_be_visible()
    p.reload()
    expect(card(p, "手工保存")).to_be_visible()
    p.locator(".nav-home a").click()
    p.locator('.top-actions [aria-label="更多操作"]').click()
    button(p.locator(".menu:popover-open"), "导入收藏").click()
    html = """<!DOCTYPE NETSCAPE-Bookmark-file-1>
    <META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">
    <TITLE>Bookmarks</TITLE><H1>Bookmarks</H1>
    <DL><p><DT><H3 ADD_DATE="1677220652" PERSONAL_TOOLBAR_FOLDER="true">常读</H3>
        <DL><p><DT><A HREF="https://example.org/local/?utm_source=browser">另一份</A>
        <DT><A HREF="https://web.example.org/docs">前端开发文档</A></DL><p>
    </DL><p>"""
    dialog.locator("input[type=file]").set_input_files(
        {"name": "bookmarks.html", "mimeType": "text/html", "buffer": html.encode()}
    )
    expect(dialog.locator("[role=status]")).to_contain_text("2")
    button(dialog, "导入收藏").click()
    expect(p.locator(".bookmark")).to_have_count(3)
    expect(p.locator(".tree-row", has_text="常读")).to_contain_text("2")
    p.locator(".top-search").click()
    p.locator(".spotlight input").fill("资料")
    expect(p.locator(".hit")).to_contain_text("手工保存")
    p.keyboard.press("Escape")
    nav(p, "清理")
    expect(p.locator(".duplicate")).to_have_count(2)
    nav(p, "设置")
    p.locator('a[href="#settings/data"]').click()
    for label, ext in [("JSON", "json"), ("HTML", "html"), ("Markdown", "md")]:
        with p.expect_download() as current:
            button(p, label).click()
        download = current.value
        assert download.suggested_filename.endswith("." + ext)
        contents = download.path().read_text(encoding="utf8")
        assert all(s in contents for s in ["手工保存", "前端开发文档", "常读"])
        download.delete()
    p.locator("select[name=cloud]").select_option("webdav")
    p.locator("input[name=webdav]").fill(base + "/store.json")
    button(p, "备份到云端").click()
    button(dialog, "确认").click()
    expect(p.locator(".cloud-settings [role=status]")).to_contain_text("备份已上传")
    assert "手工保存" in http.backup
    button(p, "从云端恢复").click()
    expect(dialog.locator("[role=status]")).to_contain_text("3")
    button(dialog, "导入收藏").click()
    expect(dialog).to_have_count(0)
    p.locator(".nav-home a").click()
    expect(p.locator(".bookmark")).to_have_count(6)
    release(ctx, p, name + "-web")
    print(
        name,
        "empty preview, persistence, nested HTML, local search, duplicates, JSON/HTML/Markdown, WebDAV HTTP restore, update OK",
        flush=True,
    )


def run(name):
    with sync_playwright() as pw, server() as (base, http):
        browser = pw.chromium.launch(
            channel=name, headless=True, args=["--no-first-run", "--no-default-browser-check"]
        )
        try:
            ctx = browser.new_context(locale="zh-CN", viewport={"width": 1280, "height": 720})
            p = ctx.new_page()
            p.set_default_timeout(6500)
            errors = []
            ctx.on("weberror", lambda e: errors.append(str(e.error)[:180]))
            ctx.on("console", lambda m: errors.append(m.text[:180]) if m.type == "error" else None)
            preview(ctx, p, base, http, name)
            assert not errors, errors
        except Exception:
            p.screenshot(path=OUT / ("v010-" + name + "-preview-failure.png"))
            print("Browser errors", errors, "page", p.locator("body").inner_text()[-420:], flush=True)
            raise
        finally:
            browser.close()


if __name__ == "__main__":
    for name in sys.argv[1:] or ["chrome", "msedge"]:
        run(name)
