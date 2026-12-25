"""Exercise checks from the visible UI and verify their effects on native bookmarks."""

from fixture import OUT, browser, server
from smoke import button, nav, card, check_layout
from playwright.sync_api import sync_playwright, expect
import sys


def check(p, w, base, name):
    public = base.replace("127.0.0.1", "reader.example.test")
    folder = w.evaluate(
        """async ([base,publicHost]) => {
        const top=(await chrome.bookmarks.getTree())[0].children[0].id
        const folder=await chrome.bookmarks.create({parentId:top,title:'体检样本'})
        const add=(title,url)=>chrome.bookmarks.create({title,url,parentId:folder.id})
        await add('报告原文',publicHost+'/doc/article')
        await add('报告副本',publicHost+'/doc/article/?utm_source=mail')
        await add('活动链接',publicHost+'/doc/event?type=2&gclid=123&spm=abc')
        for (const code of [404,410,401,403,200,503]) await add('状态 '+code,publicHost+'/status/'+code)
        await add('本机文档',base+'/doc/local')
        await add('文件','file:///D:/local-doc.pdf')
        return folder.id
    }""",
        [base, public],
    )

    def find(title):
        return w.evaluate("title=>chrome.bookmarks.search({title})", title)

    row = p.locator(".tree-row", has_text="体检样本")
    expect(row).to_contain_text("11")
    row.locator("a").click()
    expect(p.locator(".cache-coverage")).to_contain_text("已缓存 0 / 11 篇正文")
    expect(p.locator(".cache-coverage button")).to_have_text("补抓公开页（9）")
    expect(p.locator("[name=sort]")).to_have_value("default")
    p.locator("[name=filter]").select_option("hasExcerpts")
    expect(p.locator(".bookmarks .bookmark")).to_have_count(0)
    expect(p.locator(".library")).to_contain_text("没有匹配的收藏")
    p.locator("[name=filter]").select_option("all")
    button(p.locator("header.top"), "更多操作").click()
    button(p.locator(".menu:popover-open"), "抓取公开摘要").click()
    expect(p.locator("dialog p")).to_contain_text("11 条收藏")
    button(p.locator("dialog"), "取消").click()
    p.locator(".cache-coverage button").click()
    expect(p.locator("dialog p")).to_contain_text("9 条收藏")
    button(p.locator("dialog"), "抓取公开摘要").click()
    button(p.locator("dialog"), "暂停").click()
    expect(p.locator("dialog [role=status]")).to_contain_text("已暂停 · 已处理")
    p.wait_for_timeout(700)
    paused = p.locator("dialog progress").evaluate("el => el.value")
    assert paused < 9
    p.wait_for_timeout(450)
    assert p.locator("dialog progress").evaluate("el => el.value") == paused
    button(p.locator("dialog"), "继续").click()
    expect(p.locator(".toast")).to_contain_text("已在本机保存 3 份正文", timeout=12000)
    expect(p.locator(".cache-coverage")).to_contain_text("已缓存 3 / 11 篇正文")
    expect(p.locator(".cache-coverage button")).to_have_text("补抓公开页（6）")
    p.locator(".cache-coverage button").click()
    expect(p.locator("dialog p")).to_contain_text("6 条收藏")
    button(p.locator("dialog"), "取消").click()
    p.locator("[name=filter]").select_option("hasText")
    expect(p.locator(".bookmarks .bookmark")).to_have_count(3)
    p.locator("[name=filter]").select_option("all")
    expect(card(p, "报告原文").locator('[aria-label="离线阅读"]')).to_be_visible()
    for title in ["报告副本", "报告原文", "报告原文"]:
        with p.context.expect_page() as opened:
            card(p, title).locator(".item-name a").click()
        opened.value.close()
        p.bring_to_front()
    p.locator("[name=sort]").select_option("visits")
    expect(p.locator(".bookmarks .item-name a").first).to_have_text("报告原文")
    expect(p.locator(".bookmarks .item-name a").nth(1)).to_have_text("报告副本")
    card(p, "报告原文").hover()
    card(p, "报告原文").locator("[name=selected]").check()
    expect(p.locator(".cache-coverage")).to_be_hidden()
    button(p, "取消选择").click()
    expect(p.locator(".cache-coverage")).to_be_visible()
    nav(p, "清理")
    p.locator("select[name=scope]").select_option(folder)
    expect(p.locator(".duplicate")).to_have_count(2)
    p.locator(".duplicate", has_text="报告原文").locator("input").check()
    check_layout(p, name + "-duplicates")
    button(p, "清理其余 · 1").click()
    button(p.locator("dialog"), "删除").click()
    expect(p.locator(".duplicate")).to_have_count(0)
    assert not find("报告副本") and find("报告原文")
    p.locator('[href="#health/tracking"]').click()
    button(p, "清理网址 · 1").click()
    expect(p.locator("[name=clean]")).to_have_count(0)
    assert find("活动链接")[0]["url"] == public + "/doc/event?type=2"
    button(p.locator(".toast"), "一键撤销").click()
    expect(p.locator("[name=clean]")).to_have_count(1)
    assert find("活动链接")[0]["url"].endswith("&spm=abc")
    p.locator('[href="#health/dead"]').click()
    button(p, "开始检测").click()
    button(p, "暂停").click()
    expect(p.locator(".health [role=status]")).to_contain_text("已暂停")
    button(p, "继续").click()
    button(p, "停止").click()
    expect(p.locator(".health [role=status]")).to_contain_text("已停止")
    button(p, "开始检测").click()
    expect(p.locator(".health [role=status]")).to_contain_text("10 / 10", timeout=18000)
    expect(p.locator("[data-status=dead]")).to_have_count(2)
    expect(p.locator("[data-status=restricted]")).to_have_count(2)
    expect(p.locator("[data-status=skipped]")).to_have_count(2)
    expect(p.locator("[data-status=error]")).to_have_count(1)
    expect(p.locator("[name=dead]")).to_have_count(2)
    expect(button(p, "删除所选")).to_be_disabled()
    p.locator("[name=select-dead]").check()
    check_layout(p, name + "-health")
    button(p, "删除所选").click()
    button(p.locator("dialog"), "删除").click()
    expect(p.locator("[name=dead]")).to_have_count(0)
    assert not find("状态 404") and not find("状态 410") and find("状态 401") and find("状态 403")
    p.locator('[href="#health/backups"]').click()
    copies = p.locator(".copy")
    expect(copies).to_have_count(3)
    button(copies.first, "查看快照").click()
    expect(p.locator("dialog")).to_contain_text("状态 410")
    button(p.locator("dialog"), "恢复缺失收藏").click()
    expect(p.locator(".toast")).to_contain_text("已恢复 2 条收藏")
    assert find("状态 404")[0]["parentId"] == folder and find("状态 410")[0]["parentId"] == folder
    button(p, "手动备份").click()
    expect(copies).to_have_count(4)
    print(
        name,
        "coverage 0→3/11, only missing 9→6, pause/resume, visit sorting, text filter, dedupe, tracking, 401/403/404/410/503, recovery OK",
        flush=True,
    )


def run(name):
    with sync_playwright() as pw, server() as (base, http), browser(pw, name) as (ctx, p, w, errors):
        try:
            check(p, w, base, name)
            assert not errors, errors
        except Exception:
            p.screenshot(path=OUT / ("v010-" + name + "-health-failure.png"))
            print("Browser errors", errors, "page", p.locator("body").inner_text()[-420:], flush=True)
            raise


if __name__ == "__main__":
    for name in sys.argv[1:] or ["chrome", "msedge"]:
        run(name)
