"""Saving remains usable while a separately configured model works in the background."""

from fixture import OUT, browser, server
from smoke import button, card, model
from playwright.sync_api import sync_playwright, expect
import sys


def run(name):
    with sync_playwright() as pw, server() as (base, http), browser(pw, name) as (ctx, p, w, errors):
        try:
            model(p, base)
            p.locator("[name=automatic]").check()
            button(p, "保存").click()
            expect(p.locator(".settings-section [role=status]")).to_have_text("已保存")
            before = len(http.calls)
            http.enrich_delay = 2.3
            p.locator(".nav-home a").click()
            p.locator(".top-actions .add").click()
            dialog = p.locator("dialog")
            dialog.locator("[name=url]").fill(base + "/doc/intent")
            dialog.locator("[name=title]").fill("有用的工具")
            button(dialog, "保存").click()
            bookmark = card(p, "有用的工具")
            expect(bookmark).to_be_visible()
            expect(p.locator(".enrichment-progress")).to_contain_text("0 / 1", timeout=3000)
            p.locator(".top-search").click()
            q = p.locator(".spotlight input")
            q.fill("有用的工具")
            expect(p.locator(".hit").first).to_contain_text("有用的工具")
            expect(bookmark.locator(".item-summary")).to_have_count(0)
            expect(bookmark.locator(".item-summary")).to_contain_text("用于测试", timeout=5500)
            expect(p.locator(".enrichment-progress")).to_have_count(0)
            assert len(http.calls) == before + 1
            p.keyboard.press("Escape")
            p.reload()
            p.locator(".top-search").click()
            q.fill("免费抠图")
            expect(p.locator(".hit").first).to_contain_text("用途关键词")
            expect(p.locator(".hit").first).to_contain_text("有用的工具")
            assert len(http.calls) == before + 1
            p.keyboard.press("Escape")
            document = ctx.new_page()
            document.goto(base + "/doc/intent")
            expect(bookmark.locator('[aria-label="离线阅读"]')).to_be_attached(timeout=7000)
            expect(bookmark.locator(".site-icon img")).to_be_attached(timeout=4500)
            assert "/_favicon/" in bookmark.locator(".site-icon img").get_attribute("src")
            assert len(http.calls) == before + 1
            assert not errors, errors
            print(
                name,
                "background enrichment, progress, search during model delay, keywords after reload and DOM on later visit OK",
                flush=True,
            )
        except Exception:
            p.screenshot(path=OUT / ("v010-" + name + "-saved-failure.png"))
            print("Errors", errors, flush=True)
            raise


if __name__ == "__main__":
    for name in sys.argv[1:] or ["chrome", "msedge"]:
        run(name)
