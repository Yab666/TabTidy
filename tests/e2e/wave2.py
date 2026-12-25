"""Real installed browsers, an isolated native bookmark tree and controlled HTTP pages."""

import json
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import quote

from playwright.sync_api import sync_playwright, expect
from fixture import OUT, ROOT, browser, server
from smoke import button, nav, check_layout


def auto_sync(p, worker, parent, channel):
    """Use a real, cloneable FileSystemFileHandle in this temporary profile.

    The native Save As dialog is replaced by the origin-private directory.
    Permission loss is controlled separately; the actual file writer, IndexedDB
    persistence, debounce and exported content all run in Chromium.
    """
    assert p.evaluate("typeof showSaveFilePicker === 'function'")
    expect(button(p, "绑定自动同步文件")).to_be_visible()
    p.evaluate("""() => {
      window.showSaveFilePicker = async options => {
        if (options.suggestedName !== 'tabtidy-mcp.json') throw Error('unexpected picker name')
        const dir = await navigator.storage.getDirectory()
        return dir.getFileHandle('本地索引.json', {create:true})
      }
    }""")
    button(p, "绑定自动同步文件").click()
    expect(p.locator(".mcp-status")).to_contain_text("自动同步已开启 · 本地索引.json")
    read = """async () => {
      const dir = await navigator.storage.getDirectory()
      const handle = await dir.getFileHandle('本地索引.json')
      return JSON.parse(await (await handle.getFile()).text())
    }"""
    initial = p.evaluate(read)
    def changed(previous):
        for _ in range(60):
            value = p.evaluate(read)
            if value["exportedAt"] != previous["exportedAt"]:
                return value
            p.wait_for_timeout(100)
        raise AssertionError("MCP index was not refreshed")

    assert initial["format"] == "TabTidy MCP"
    assert sum(1 for row in initial["bookmarks"] if row["info"].get("page", {}).get("text")) == 2
    p.reload()
    expect(button(p, "立即同步")).to_be_visible()
    p.wait_for_timeout(1450)
    assert p.evaluate(read) == initial, "An unchanged reload must not rewrite the index"
    item = worker.evaluate("""async id => {
        const b = await chrome.bookmarks.create({parentId:id, title:'月相日历', url:'https://moon.example.org/'})
        await chrome.bookmarks.update(b.id, {title:'月相观测日历'})
        return b.id
    }""", parent)
    expect(p.locator(".tree-row", has_text="摄影资料")).to_contain_text("4")
    p.wait_for_timeout(350)
    assert p.evaluate(read) == initial, "Expected a debounced write"
    updated = changed(initial)
    assert any(row["title"] == "月相观测日历" for row in updated["bookmarks"])
    p.evaluate("""() => {
      const proto = FileSystemFileHandle.prototype
      window.allowed = false
      window.requests = 0
      proto.queryPermission = async () => window.allowed ? 'granted' : 'prompt'
      proto.requestPermission = async () => { window.requests++; window.allowed = true; return 'granted' }
      window.dispatchEvent(new Event('focus'))
    }""")
    expect(button(p, "恢复自动同步")).to_be_visible()
    worker.evaluate("id=>chrome.bookmarks.remove(id)", item)
    expect(p.locator(".tree-row", has_text="摄影资料")).to_contain_text("3")
    p.wait_for_timeout(1400)
    assert p.evaluate("window.requests") == 0 and p.evaluate(read) == updated
    expect(p.locator(".toast[data-error=true]")).to_have_count(0)
    button(p, "恢复自动同步").click()
    expect(button(p, "立即同步")).to_be_visible()
    assert p.evaluate("window.requests") == 1
    restored = changed(updated)
    # Edge may add OEM bookmarks after startup. Validate the deleted record,
    # the captured articles and the current tree, including any native additions.
    assert not any(row["id"] == item for row in restored["bookmarks"])
    assert [b for b in restored["bookmarks"] if b["parentId"] == parent] == [
        b for b in initial["bookmarks"] if b["parentId"] == parent
    ]
    current = worker.evaluate("""async () => {
        const walk = b => b.url ? [b.id] : (b.children || []).flatMap(walk)
        return (await chrome.bookmarks.getTree()).flatMap(walk).sort()
    }""")
    assert sorted(b["id"] for b in restored["bookmarks"]) == current
    button(p, "立即同步").click()
    assert changed(restored)["bookmarks"] == restored["bookmarks"]
    button(p, "解除绑定").click()
    expect(button(p, "绑定自动同步文件")).to_be_visible()
    assert p.evaluate(read)["bookmarks"] == restored["bookmarks"]
    p.reload()
    expect(button(p, "绑定自动同步文件")).to_be_visible()
    # In browsers without a picker only the original manual download is shown.
    p.evaluate("window.showSaveFilePicker = undefined")
    p.locator('[href="#settings/recall"]').click()
    p.locator('[href="#settings/mcp"]').click()
    expect(button(p, "导出本地知识库")).to_be_visible()
    expect(button(p, "绑定自动同步文件")).to_have_count(0)
    print(channel, "MCP OPFS write, persisted handle, unchanged reload, debounce, permission loss/restore, manual sync, unlink and fallback OK", flush=True)


def restart_background(ctx, page, worker, results):
    """Force the MV3 worker to stop, then wake it with a new results document."""
    cdp = ctx.new_cdp_session(page)
    versions = {}

    def update(event):
        for version in event["versions"]:
            if version["scriptURL"] == worker.url:
                versions[version["versionId"]] = version["runningStatus"]

    def wait_for(state):
        for _ in range(50):
            page.wait_for_timeout(100)
            for key, value in versions.items():
                if value == state:
                    return key
        raise AssertionError((state, versions))

    def offscreen():
        return page.evaluate("""async () => {
          const contexts = await chrome.runtime.getContexts({contextTypes:['OFFSCREEN_DOCUMENT']})
          return contexts.map(c => c.contextId)
        }""")

    try:
        original = offscreen()
        assert len(original) == 1
        cdp.on("ServiceWorker.workerVersionUpdated", update)
        cdp.send("ServiceWorker.enable")
        cdp.send("ServiceWorker.stopWorker", {"versionId": wait_for("running")})
        wait_for("stopped")
        results.reload()
        expect(results.locator("#tabtidy-recall")).to_be_visible(timeout=9000)
        wait_for("running")
        assert offscreen() == original
    finally:
        cdp.detach()


def shadow_button(ctx, page, name):
    # Resolve a closed shadow tree through Chromium's accessibility tree.
    cdp = ctx.new_cdp_session(page)
    try:
        page.wait_for_timeout(340)
        nodes = cdp.send("Accessibility.getFullAXTree")["nodes"]
        buttons = {
            n["name"]["value"]: n["backendDOMNodeId"]
            for n in nodes if n["role"]["value"] == "button" and "name" in n
        }
        assert name in buttons, buttons
        quad = cdp.send("DOM.getBoxModel", {"backendNodeId": buttons[name]})["model"]["border"]
        page.mouse.click((quad[0] + quad[4]) / 2, (quad[1] + quad[5]) / 2)
    finally:
        cdp.detach()


def run(channel):
    with sync_playwright() as pw, server() as (base, http), browser(pw, channel) as (ctx, p, w, errors):
        host = base.replace("127.0.0.1", "reader.example.test")
        title = "星空摄影指南 · 夜间长曝光"
        name = "wave2-" + channel
        try:
            p.evaluate("""() => {
              window.ranked = []
              const send = Worker.prototype.postMessage
              const observed = new WeakSet()
              Worker.prototype.postMessage = function(...args) {
                if (!observed.has(this)) {
                  observed.add(this)
                  this.addEventListener('message', e => {
                    const hit = e.data.result?.[0]
                    if (hit?.bm25 > 0) window.ranked.push([hit.bm25, hit.cosine, hit.source])
                  })
                }
                send.apply(this,args)
              }
            }""")
            parent = w.evaluate("""async () => {
              const bar = (await chrome.bookmarks.getTree())[0].children[0]
              return (await chrome.bookmarks.create({parentId:bar.id,title:'摄影资料'})).id
            }""")
            for path in ["/guide", "/renamed"]:
                url = host + path
                saved_title = title if path == "/guide" else "星空摄影指南 · 野外选址"
                w.evaluate("details => chrome.bookmarks.create(details)", {"parentId": parent, "title": saved_title, "url": url})
                article = ctx.new_page()
                article.goto(url)
                expect(p.locator('[aria-label="离线阅读"]')).to_have_count(1 if path == "/guide" else 2, timeout=12000)
                assert p.evaluate("""async url => {
                  const db = await new Promise(resolve => {
                    const req=indexedDB.open('tabtidy-bookmarks')
                    req.onsuccess=()=>resolve(req.result)
                  })
                  const records=await new Promise(resolve => {
                    const req=db.transaction('metadata').objectStore('metadata').getAll()
                    req.onsuccess=()=>resolve(req.result)
                  })
                  db.close()
                  return records.some(b=>b.url===url && b.info.page?.source==='dom' &&
                    /^[0-9a-f]{16}$/.test(b.info.page.simhash) && b.info.page.text.includes('银河拍摄'))
                }""", url)
                article.close()
            missing = w.evaluate("details => chrome.bookmarks.create(details)", {
                "title": "失效", "url": host + "/status/404", "parentId": parent,
            })
            p.bring_to_front()
            p.locator(".top-search").click()
            p.locator(".spotlight input").fill("银河拍摄")
            expect(p.locator(".hit").first).to_contain_text("网页正文")
            assert any("worker-" in worker.url for worker in p.workers)
            assert p.evaluate("window.ranked.some(([score, cosine, source]) => score > 0 && Number.isFinite(cosine) && source === 'body')")
            assert not p.locator(".toast[data-error=true]").count()
            check_layout(p, name + "-search")
            p.keyboard.press("Escape")
            nav(p, "设置")
            p.locator('[href="#settings/mcp"]').click()
            auto_sync(p, w, parent, channel)
            with TemporaryDirectory(dir=OUT) as tmp:
                with p.expect_download() as download:
                    button(p, "导出本地知识库").click()
                file = Path(tmp) / download.value.suggested_filename
                download.value.save_as(file)
                data = json.loads(file.read_text(encoding="utf-8"))
                assert len([b for b in data["bookmarks"] if b["info"].get("page", {}).get("simhash")]) == 2
                assert data["format"] == "TabTidy MCP"
                script = str(ROOT / "mcp" / "server.mjs")
                p.locator('[name=mcp-server]').fill(script)
                p.locator('[name=mcp-index]').fill(str(file))
                expected = p.locator(".mcp-config pre").inner_text()
                config = json.loads(expected)["mcpServers"]["tabtidy"]
                assert config == {"command": "node", "args": [script, str(file)]}
                messages = [
                    {"id": 1, "method": "initialize", "params": {"protocolVersion": "2025-11-25",
                        "clientInfo": {"name": "integration", "version": "1"}, "capabilities": {}}},
                    {"method": "notifications/initialized"},
                    {"id": 2, "method": "tools/call", "params": {"name": "search_bookmarks",
                        "arguments": {"query": "银河拍摄", "folder": parent}}},
                ]
                process = subprocess.run(
                    ["node", script, str(file)], check=True, timeout=12, capture_output=True,
                    input="".join(json.dumps(dict(jsonrpc="2.0", **m)) + "\n" for m in messages).encode(),
                )
                reply = json.loads(process.stdout.splitlines()[-1])
                assert reply["id"] == 2 and not reply["result"]["isError"]
                hits = json.loads(reply["result"]["content"][0]["text"])["matches"]
                assert len(hits) == 2 and all("银河拍摄" in hit["snippet"] for hit in hits)
                button(p, "复制配置").click()
                expect(p.locator(".toast")).to_contain_text("已复制配置")
                button(p, "Codex").click()
                expect(p.locator(".mcp-config pre")).to_contain_text("[mcp_servers.tabtidy]")
                p.locator('[name=mcp-server]').fill("")
                p.locator('[name=mcp-index]').fill("")
                if p.locator(".toast").count():
                    p.locator(".toast button.icon").click()
                p.reload()
                expect(button(p, "绑定自动同步文件")).to_be_visible()
                check_layout(p, name + "-mcp")
            results = ctx.new_page()
            # Edge expects vendor globals on Bing and Google search pages.
            # GitHub search works without these on a controlled HTML page.
            search_host = "github.com" if channel == "msedge" else "www.bing.com"
            results.route("https://" + search_host + "/**", lambda route: route.fulfill(
                status=200, content_type="text/html; charset=utf-8",
                body="<title>星空摄影指南</title><main><h1>星空摄影指南</h1></main>"))
            search_url = "https://" + search_host + "/search?q="
            results.goto(search_url + quote("星空摄影指南"))
            host_element = results.locator("#tabtidy-recall")
            expect(host_element).to_be_visible(timeout=9000)
            restart_background(ctx, p, w, results)
            # A native edit must invalidate the index even if its row count stays the same.
            term = "深海声呐测距"
            rename = "([id,title]) => chrome.bookmarks.update(id,{title})"
            p.evaluate(rename, [missing["id"], term])
            expect(p.locator(".tree-row", has_text="摄影资料")).to_contain_text("3")
            old = host_element.element_handle()
            results.evaluate("url => history.pushState({}, '', url)", search_url + quote(term))
            results.wait_for_function("old => !old.isConnected", arg=old)
            assert old.evaluate("node => node.ownerDocument === document")
            expect(host_element).to_be_visible(timeout=9000)
            shadow_button(ctx, results, "收藏里有 1 条相关内容")
            with ctx.expect_page() as changed:
                shadow_button(ctx, results, term)
            changed.value.wait_for_load_state()
            assert changed.value.url == missing["url"]
            changed.value.close()
            p.evaluate(rename, [missing["id"], "失效"])
            results.bring_to_front()
            results.goto(search_url + quote("星空摄影指南"))
            expect(host_element).to_be_visible(timeout=9000)
            assert results.evaluate("document.querySelector('#tabtidy-recall').shadowRoot === null")
            results.wait_for_timeout(320)
            results.screenshot(path=OUT / ("v010-" + name + "-recall.png"))
            shadow_button(ctx, results, "收藏里有 2 条相关内容")
            results.wait_for_timeout(250)
            results.screenshot(path=OUT / ("v010-" + name + "-expanded.png"))
            with ctx.expect_page() as original:
                shadow_button(ctx, results, title)
            article = original.value
            article.wait_for_load_state()
            assert "#:~:text=" in article.url, article.url
            article.close()
            results.bring_to_front()
            with ctx.expect_page() as opened:
                shadow_button(ctx, results, "离线阅读快照")
            reader = opened.value
            expect(reader.locator(".reader")).to_contain_text("银河拍摄")
            reader.close()
            results.bring_to_front()
            shadow_button(ctx, results, "不再提示此网站")
            expect(host_element).to_have_count(0)
            results.reload()
            results.wait_for_timeout(1400)
            expect(host_element).to_have_count(0)
            p.bring_to_front()
            p.locator('[href="#settings/recall"]').click()
            expect(p.locator(".settings-section")).to_contain_text(search_host)
            check_layout(p, name + "-muted")
            button(p, "恢复提示").click()
            expect(p.locator(".settings-section")).not_to_contain_text(search_host)
            results.bring_to_front()
            results.reload()
            expect(host_element).to_be_visible()
            shadow_button(ctx, results, "关闭并暂停提示 30 分钟")
            expect(host_element).to_have_count(0)
            results.close()
            p.bring_to_front()
            expect(p.locator(".settings-section")).to_contain_text("已暂停至")
            p.locator('[name=recall]').click()
            expect(p.locator('[name=recall]')).not_to_be_checked()
            p.reload()
            expect(p.locator('[name=recall]')).not_to_be_checked()
            p.locator('[name=recall]').click()
            expect(p.locator('[name=recall]')).to_be_checked()
            p.locator("[data-choice=navy]").click()
            expect(p.locator("html")).to_have_attribute("data-theme", "navy")
            article = ctx.new_page()
            article.goto(host + "/topic")
            expect(article.locator("#tabtidy-recall")).to_be_visible()
            shadow_button(ctx, article, "收藏里有 2 条相关内容")
            article.wait_for_timeout(300)
            article.screenshot(path=OUT / ("v010-" + name + "-article.png"))
            article.close()
            p.bring_to_front()
            p.locator("[data-choice=light]").click()
            http.drifted = True
            nav(p, "清理")
            p.locator("select[name=scope]").select_option(parent)
            p.locator('[href="#health/dead"]').click()
            button(p, "开始检测").click()
            expect(p.locator(".health [role=status]")).to_contain_text("3 / 3", timeout=17000)
            expect(p.locator("[data-status=drift]")).to_have_count(2)
            expect(p.locator(".drift-group")).to_contain_text("域名出售")
            expect(p.locator(".drift-group")).to_contain_text("new.example.test")
            p.locator("[name=select-dead]").check()
            expect(p.locator("[name=drift]:checked")).to_have_count(0)
            p.locator("[name=select-dead]").uncheck()
            expect(button(p, "删除所选")).to_be_disabled()
            check_layout(p, name + "-drift")
            button(p.locator(".drift-group"), "离线阅读快照").first.click()
            expect(p.locator(".reader")).to_contain_text("银河拍摄")
            p.keyboard.press("Escape")
            p.locator("[name=drift]").first.check()
            button(p, "删除所选").click()
            button(p.locator("dialog"), "删除").click()
            expect(p.locator("[name=drift]")).to_have_count(1)
            button(p.locator(".toast"), "一键撤销").click()
            expect(p.locator(".tree-row", has_text="摄影资料")).to_contain_text("3")
            assert not errors, errors
            print(channel, ctx.browser.version, "DOM fingerprint, WASM worker, MV3 restart, native refresh, MCP export, SPA recall, mute, "
                  "cooldown, offline copy, direct and redirected drift, removal and undo OK", flush=True)
        except Exception:
            print("Browser errors", errors, p.locator("body").inner_text()[-500:], flush=True)
            p.screenshot(path=OUT / f"v010-{name}-failure-0.png")
            raise


if __name__ == "__main__":
    for name in sys.argv[1:] or ["chrome", "msedge"]:
        run(name)
