"""Isolated browser fixtures. No real profile, account, bookmark or API key is used."""

from contextlib import contextmanager
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
from urllib.parse import urlparse
from html import escape
import json
import time

ROOT = Path(__file__).resolve().parents[2]
DIST = ROOT / "dist"
OUT = ROOT / ".impeccable" / "review"
OUT.mkdir(parents=True, exist_ok=True)
SITES = [
    (
        "开发文档",
        [
            ("React 中文文档", "react.dev"),
            ("MDN Web Docs", "developer.mozilla.org"),
            ("TypeScript 手册", "typescriptlang.org"),
            ("GitHub", "github.com"),
        ],
    ),
    (
        "产品设计",
        [
            ("Figma Community", "figma.com"),
            ("设计系统 · Apple", "developer.apple.com"),
            ("Dribbble", "dribbble.com"),
            ("Unsplash", "unsplash.com"),
        ],
    ),
    ("AI 工具", [("ChatGPT", "chatgpt.com"), ("Ollama", "ollama.com"), ("Hugging Face", "huggingface.co")]),
    ("稍后阅读", [("CSS-Tricks", "css-tricks.com"), ("The Verge", "theverge.com")]),
]


def seed(profile, count=0):
    folder = Path(profile) / "Default"
    folder.mkdir(exist_ok=True)
    index = 3

    def node(title, url=None, ident=None):
        nonlocal index
        if ident is None:
            index += 1
        data = dict(
            name=title,
            id=str(ident or index),
            type="url" if url else "folder",
            date_added=str(13390000000000000 + index * 1000000),
        )
        if url:
            data["url"] = url
        else:
            data["children"] = []
        return data

    roots = dict(
        bookmark_bar=node("Bookmarks bar", ident=1),
        other=node("Other bookmarks", ident=2),
        synced=node("Mobile bookmarks", ident=3),
    )
    top = roots["bookmark_bar"]["children"]
    for title, sites in SITES:
        parent = node(title)
        top.append(parent)
        for name, address in sites:
            parent["children"].append(node(name, "https://" + address + "/"))
        if title == "开发文档":
            sub = node("框架")
            sub["children"].append(node("Vite 指南", "https://vite.dev/guide/"))
            parent["children"].append(sub)
    top.append(node("首页", "https://example.org/guide"))
    top.append(node("轻松去除背景", "https://remove.bg/"))
    roots["other"]["children"].append(node("PDF 手册", "file:///D:/local-only-book.pdf"))
    for n in range(count):
        roots["other"]["children"].append(node("Article " + str(n), "https://test.example/" + str(n)))
    (folder / "Bookmarks").write_text(
        json.dumps(dict(roots=roots, version=1), ensure_ascii=False), encoding="utf-8"
    )


class Handler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def serve_bytes(self, content, kind="application/json", status=200, cookie=None):
        data = content.encode()
        self.send_response(status)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Content-Type", kind + "; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        if cookie:
            self.send_header("Set-Cookie", cookie)
        self.end_headers()
        if self.command != "HEAD":
            try:
                self.wfile.write(data)
            except (ConnectionAbortedError, ConnectionResetError, BrokenPipeError):
                # The health scanner cancels in-flight response bodies on Stop.
                pass

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Access-Control-Allow-Headers", "authorization,content-type")
        self.send_header("Access-Control-Allow-Methods", "GET,POST,PUT,HEAD,OPTIONS")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()

    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        path = urlparse(self.path).path
        if path == "/topic":
            self.serve_bytes("<title>星空摄影指南</title><article><h1>星空摄影指南</h1><p>摄影入门</p></article>", "text/html")
        elif path in ("/guide", "/renamed", "/parking"):
            if path == "/renamed" and self.server.drifted:
                self.send_response(302)
                self.send_header("Location", f"http://new.example.test:{self.server.server_port}/parking")
                self.end_headers()
                return
            if path == "/parking" or self.server.drifted:
                self.serve_bytes("<title>域名出售</title><main>This domain is for sale. Buy this domain.</main>", "text/html")
            elif path == "/renamed":
                self.serve_bytes(
                    "<title>星空摄影指南 · 野外选址</title><article><h1>星空摄影指南</h1>"
                    "<p>银河拍摄前先查看月升和月落时间。晴朗无月的夜晚，选择视野开阔、远离路灯的观测地点。</p></article>",
                    "text/html",
                )
            else:
                self.serve_bytes(
                    "<title>星空摄影指南 · 夜间长曝光</title><article><h1>星空摄影指南</h1>"
                    "<p>用三脚架固定相机，降低画面抖动。设置快门时间后检查星轨，选择合适的光圈与感光度。</p>"
                    "<p>银河拍摄需要避开城市光污染。</p></article>",
                    "text/html",
                )
        elif path.startswith("/doc/"):
            name = escape(path.split("/")[-1])
            if path.endswith("private") and "member=yes" not in self.headers.get("Cookie", ""):
                self.serve_bytes("Please sign in", "text/plain", 401)
                return
            html = (
                '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>阅读笔记 '
                + name
                + '</title><link rel="icon" type="image/png" href="/icons/icon-48.png"><meta name="description" content="测试文章"></head>'
                + "<body><nav>导航</nav><article><h1>阅读笔记</h1><p>登录后可见的图形设计方法。</p>"
                + '<div style="height:1600px"></div><p id="target">Enable offline preview settings for the reader</p>'
                + '<p>本地搜索可以直接找到长文末尾的恒星图谱。</p><div style="height:900px"></div></article></body></html>'
            )
            self.serve_bytes(html, "text/html")
        elif path == "/login":
            self.serve_bytes(
                '<a href="/doc/private">Open private article</a>',
                "text/html",
                cookie="member=yes; HttpOnly; Path=/",
            )
        elif path.startswith("/status/"):
            time.sleep(0.38)
            self.serve_bytes("status", "text/plain", int(path.split("/")[-1]))
        elif path in ("/v1/models", "/api/tags"):
            self.server.calls.append(path)
            self.serve_bytes(
                json.dumps(
                    {"data": [{"id": "test-driver"}]}
                    if "models" in path
                    else {"models": [{"name": "test-ollama"}]}
                )
            )
        elif path == "/favicon.ico":
            self.serve_bytes("", "image/x-icon", 204)
        elif path == "/store.json":
            self.serve_bytes(self.server.backup)
        else:
            super().do_GET()

    def do_PUT(self):
        self.server.backup = self.rfile.read(int(self.headers["Content-Length"])).decode()
        self.serve_bytes("{}")

    def do_POST(self):
        if self.path not in ("/v1/chat/completions", "/api/chat"):
            self.serve_bytes("{}", status=404)
            return
        self.server.calls.append(self.path)
        payload = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        system, user = [m["content"] for m in payload["messages"]]
        response = "OK"
        if "Task: organize" in system:
            items = json.loads(user)["bookmarks"]
            changes = [
                {"id": b["id"], "title": "设计教程", "folder": "设计资料"}
                for b in items
                if b["title"] == "首页"
            ]
            response = json.dumps(dict(changes=changes), ensure_ascii=False)
        elif "Task: enrich" in system:
            time.sleep(self.server.enrich_delay)
            items = json.loads(user)["bookmarks"]
            response = json.dumps(
                {
                    "items": [
                        dict(
                            id=b["id"],
                            summary="用于测试本地关键词的简介。",
                            tags=["工具", "图片"],
                            keywords=["抠图", "去背景", "透明底"],
                        )
                        for b in items
                    ]
                },
                ensure_ascii=False,
            )
        elif "Task: answer" in system:
            docs = json.loads(user)["documents"]
            quote = "Enable offline preview settings for the reader"
            hits = [
                {"id": d["id"], "quote": quote}
                for d in docs
                if quote in (d.get("text") or "") or quote in d.get("excerpts", [])
            ]
            response = json.dumps(dict(answer="本机资料提到了预览设置。", hits=hits), ensure_ascii=False)
        msg = {"content": response}
        self.serve_bytes(
            json.dumps({"message": msg} if self.path == "/api/chat" else {"choices": [{"message": msg}]})
        )


@contextmanager
def server():
    with ThreadingHTTPServer(("127.0.0.1", 0), partial(Handler, directory=str(DIST))) as http:
        http.calls = []
        http.backup = ""
        http.enrich_delay = 0
        http.drifted = False
        thread = Thread(target=http.serve_forever, daemon=True)
        thread.start()
        try:
            yield "http://127.0.0.1:" + str(http.server_port), http
        finally:
            http.shutdown()
            thread.join(5)


@contextmanager
def browser(playwright, channel, count=0, headed=False):
    with TemporaryDirectory(prefix="tabtidy-v010-", dir=OUT, ignore_cleanup_errors=True) as directory:
        seed(directory, count)
        args = [
            "--headless=new",
            "--no-first-run",
            "--no-default-browser-check",
            "--disable-sync",
            "--no-proxy-server",
            "--disable-background-networking",
            "--enable-unsafe-extension-debugging",
            "--host-resolver-rules=MAP *.example.test 127.0.0.1, EXCLUDE localhost, EXCLUDE 127.0.0.1, MAP * ~NOTFOUND",
        ]
        if headed:
            args.remove("--headless=new")
            args += ["--force-renderer-accessibility", "--window-position=55,45"]
        if channel == "msedge":
            args += ["--load-extension=" + str(DIST), "--disable-extensions-except=" + str(DIST)]
        ctx = playwright.chromium.launch_persistent_context(
            directory,
            channel=channel,
            headless=False,
            args=args,
            ignore_default_args=["--disable-extensions"],
            locale="zh-CN",
            viewport={"width": 1280, "height": 720},
        )
        try:
            if channel != "msedge":
                ctx.browser.new_browser_cdp_session().send("Extensions.loadUnpacked", {"path": str(DIST)})
            errors = []
            ctx.on("weberror", lambda e: errors.append(str(e.error)[:200]))
            ctx.on(
                "console",
                lambda m: errors.append(m.text[:200])
                if m.type == "error" and m.location.get("url", "").startswith("chrome-extension:")
                else None,
            )
            page = ctx.pages[0]
            page.set_default_timeout(6000)
            deadline = time.monotonic() + 12
            while not any(w.url.endswith("/background.js") for w in ctx.service_workers):
                if time.monotonic() >= deadline:
                    raise AssertionError("Extension worker did not start")
                page.wait_for_timeout(100)
            worker = next(w for w in ctx.service_workers if w.url.endswith("/background.js"))
            page.goto(worker.url.replace("background.js", "index.html"))
            page.wait_for_selector(".workspace")
            yield ctx, page, worker, errors
        finally:
            ctx.close()
