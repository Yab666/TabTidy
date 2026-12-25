"""Time native input to rendered local results in an isolated, real browser."""

from fixture import browser
from playwright.sync_api import sync_playwright, expect
import sys
from statistics import median

sys.stdout.reconfigure(encoding="utf-8")


def run(channel, n, articles=0):
    with sync_playwright() as pw, browser(pw, channel, n) as (ctx, p, w, errors):
        expect(p.locator(".collection-line .qty")).to_be_visible(timeout=25000)
        total = int(p.locator(".qty").inner_text())
        assert total >= n + 17
        if articles:
            # Synthetic long text exists only in this throwaway performance profile.
            p.evaluate(
                """async count => {
                const db=await new Promise(resolve=>{
                    const open=indexedDB.open('tabtidy-bookmarks')
                    open.onsuccess=()=>resolve(open.result)
                })
                const rows=(await chrome.bookmarks.search('Article ')).slice(0,count)
                await new Promise((resolve,reject)=>{
                    const tx=db.transaction('metadata','readwrite')
                    for (const {id,url,title} of rows) {
                        const text=('本地离线阅读材料。生态地理研究方法，观测数据的保存与利用。'.repeat(600)).slice(0,15970)+'长文结尾'+id
                        const info={keywords:[],tags:[],excerpts:[],summary:'',visits:0,note:'',pinned:false,
                            page:{text,title,description:'',source:'dom',capturedAt:Date.now()}}
                        tx.objectStore('metadata').put({id,url,info},[id,url])
                    }
                    tx.oncomplete=resolve
                    tx.onabort=()=>reject(tx.error)
                })
                db.close()
            }""",
                articles,
            )
            p.reload()
            p.wait_for_selector(".workspace", timeout=20000)
        p.locator(".top-search").click()
        expect(p.locator(".spotlight input")).to_be_focused()
        external = []
        p.on(
            "request",
            lambda req: external.append(req.url) if req.url.startswith(("http:", "https:")) else None,
        )
        if articles:
            p.locator(".spotlight input").fill("长文结尾")
            expect(p.locator(".hit").first).to_contain_text("网页正文")
        result = p.evaluate("""async () => {
            const box=document.querySelector('.spotlight input')
            const hits=document.querySelector('.spotlight .hits')
            const change=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set
            const times=[]
            for(let i=0;i<126;i++) {
                const term=['React','Article 8','前端开发','开发文档','长文结尾','Article 621'][i%6]
                await new Promise(resolve=>requestAnimationFrame(resolve))
                const time=await new Promise(resolve=>{
                    const observer=new MutationObserver(()=>{
                        if (hits.getAttribute('aria-busy') !== 'false') return
                        observer.disconnect()
                        resolve(performance.now()-start)
                    })
                    observer.observe(hits,{attributes:true,attributeFilter:['aria-busy'],childList:true,characterData:true,subtree:true})
                    const start=performance.now()
                    change.call(box,term)
                    box.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:term}))
                })
                if(i>=6) times.push(time)
            }
            return times
        }""")
        expect(p.locator(".hit").first).to_contain_text("Article 621")
        assert any("worker-" in worker.url for worker in p.workers)
        expect(p.locator(".toast[data-error=true]")).to_have_count(0)
        p95 = sorted(result)[113]
        p99 = sorted(result)[118]
        print(
            channel,
            ctx.browser.version,
            total,
            "bookmarks,",
            articles,
            "long articles, 120 local searches. median / p95 / p99 / max (ms)",
            round(median(result), 2),
            round(p95, 2),
            round(p99, 2),
            round(max(result), 2),
            "HTTP requests",
            len(external),
            flush=True,
        )
        assert not external and not errors, errors
        assert p95 < 30, "p95 target exceeded"
        if n == 10000:
            assert p99 < 10, "10k input-to-DOM p99 target exceeded"


if __name__ == "__main__":
    for name in sys.argv[1:] or ["chrome", "msedge"]:
        run(name, 5000)
        run(name, 5000, 500)
        run(name, 10000)
