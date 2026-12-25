import 'fake-indexeddb/auto'
import { expect, test } from 'vitest'
import { search } from '../src/core/search'
import { previewStore } from '../src/data/bookmarks'
import { Database } from '../src/data/database'
import { readLibrary } from '../src/data/library'
import { applyEnrichment, saveTabs } from '../src/data/save'
import { tabPages } from '../src/platform/tabs'

test('saving a window creates an ordered folder, caches only available DOM snapshots, and persists AI keywords', async () => {
  const db = new Database(crypto.randomUUID())
  const store = previewStore(db)
  const pages = tabPages(
    [
      { id: 1, url: 'https://a.example/' },
      { id: 2, url: 'file:///local.pdf' },
    ],
    'chrome-extension://id/'
  )
  const result = await saveTabs(db, store, pages, '1', 'My window', async (id) =>
    id === 1
      ? { title: 'Private', description: '', text: 'membership', capturedAt: 1, source: 'dom' }
      : undefined
  )
  expect(result.saved).toHaveLength(2)
  expect(result.cached).toBe(1)
  const before = await readLibrary(db, store)
  expect(before.items.map((b) => b.path.at(-1))).toEqual(['My window', 'My window'])
  await applyEnrichment(db, store, before.items, [
    { id: before.items[0].id, tags: ['A', 'B'], summary: 'Photo', keywords: ['抠图'] },
  ])
  const live = await readLibrary(db, store)
  expect(live.items[0].info.page?.text).toBe('membership')
  expect(live.items[1].info.page).toBeUndefined()
  expect(search(live.items, '抠图')[0].bookmark.id).toBe(before.items[0].id)
})
