import { configured } from '../ai/client'
import { enrich } from '../ai/tasks'
import { announce, nativeStore } from '../data/bookmarks'
import { database as db } from '../data/database'
import { saveExcerpt } from '../data/excerpts'
import { editInfo, readInfo, readLibrary, type Ref } from '../data/library'
import { preferences } from '../data/preferences'
import { applyEnrichment } from '../data/save'
import { captureDocument } from '../platform/document'

const store = nativeStore()

export function enrichSaved(saved: Ref[]) {
  return navigator.locks.request('tabtidy-enrichment', () => runEnrichment(saved))
}

async function runEnrichment(saved: Ref[]) {
  const { autoEnrich, model } = await preferences(db)
  if (!autoEnrich || !configured(model)) return
  const wanted = new Map(saved.map((item) => [item.id, item.url]))
  const library = await readLibrary(db, store)
  const items = library.items.filter((b) => b.url === wanted.get(b.id) && !b.info.keywords.length)
  if (!items.length) return
  const progress = (done: number, total: number, failed = false) =>
    chrome.storage.session.set({ enrichment: { done, total, failed, at: Date.now() } })
  try {
    const values = await enrich(model, items, (n, total) => {
      if (n < total) void progress(n, total)
    })
    const applied = await applyEnrichment(db, store, items, values)
    if (applied !== items.length) await progress(applied, items.length, true)
    else await chrome.storage.session.remove('enrichment')
    announce()
  } catch {
    await progress(0, items.length, true)
  }
}

export async function clip(info: chrome.contextMenus.OnClickData, tab?: chrome.tabs.Tab) {
  const url = info.pageUrl || tab?.url
  if (!url || !info.selectionText || !tab?.id) throw new Error('noSelection')
  const { excerptFolder } = await preferences(db)
  const [item, page] = await Promise.all([
    navigator.locks.request('tabtidy-bookmark-edit', () =>
      saveExcerpt(db, store, { url, title: tab.title || url }, info.selectionText!, excerptFolder)
    ),
    captureDocument(tab.id, url),
  ])
  const ref = { id: item.id, url: item.url! }
  if (page) await editInfo(db, ref, { page })
  announce()
  void enrichSaved([ref])
}

export async function cacheVisit(tabId: number, url: string) {
  if (!/^https?:\/\//i.test(url)) return
  const matches = await chrome.bookmarks.search({ url })
  if (!matches.length) return
  const pending: Ref[] = []
  for (const node of matches) {
    if (!node.url) continue
    const ref = { id: node.id, url: node.url }
    const record = await readInfo(db, ref)
    if (record?.page?.source !== 'dom') pending.push(ref)
  }
  if (!pending.length) return
  const page = await captureDocument(tabId, url)
  if (!page) return
  for (const ref of pending) await editInfo(db, ref, { page })
  announce()
}
