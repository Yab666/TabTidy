import type { Enrichment } from '../ai/tasks'
import { Batch } from '../core/batch'
import type { Bookmark, PageText } from '../core/tree'
import { canOpen } from '../core/urls'
import { captureDocument } from '../platform/document'
import type { TabPage } from '../platform/tabs'
import type { BookmarkStore } from './bookmarks'
import type { Database } from './database'
import { editInfo, readLibrary, type Ref } from './library'

export async function saveTabs(
  db: Database,
  store: BookmarkStore,
  tabs: TabPage[],
  parentId: string,
  folder?: string,
  capture = captureDocument
) {
  const supported = tabs.filter((t) => canOpen(t.url))
  if (!supported.length) throw new Error('nothingSelected')
  if (folder?.trim()) parentId = (await store.create({ parentId, title: folder.trim() })).id
  const saved: Ref[] = []
  let cached = 0
  const captured = new Map<number, PageText>()
  const batch = new Batch().run(
    supported,
    async (tab) => {
      const page = await capture(tab.id, tab.url)
      if (page) captured.set(tab.id, page)
    },
    4
  )
  const rows: { tab: TabPage; bookmark: Ref }[] = []
  for (const tab of supported) {
    try {
      const result = await store.create({ parentId, title: tab.title, url: tab.url })
      const bookmark = { id: result.id, url: result.url! }
      saved.push(bookmark)
      rows.push({ tab, bookmark })
    } catch {
      /* Report partial success by the count of actual writes. */
    }
  }
  await batch
  for (const { tab, bookmark } of rows) {
    const page = captured.get(tab.id)
    if (page) {
      await editInfo(db, bookmark, { page })
      cached++
    }
  }
  if (!saved.length) throw new Error('saveFailed')
  return { saved, cached }
}

export async function applyEnrichment(
  db: Database,
  store: BookmarkStore,
  before: Bookmark[],
  result: Enrichment[]
) {
  const [live, original] = [await readLibrary(db, store), new Map(before.map((b) => [b.id, b]))]
  const items = new Map(live.items.map((b) => [b.id, b]))
  let count = 0
  for (const data of result) {
    const item = items.get(data.id)
    if (!item || original.get(data.id)?.url !== item.url) continue
    await editInfo(db, item, (info) => ({
      tags: [...new Set([...info.tags, ...data.tags])],
      summary: info.summary || data.summary,
      keywords: [...new Set([...info.keywords, ...data.keywords])],
    }))
    count++
  }
  return count
}
