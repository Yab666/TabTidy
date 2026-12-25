import 'fake-indexeddb/auto'
import { expect, test } from 'vitest'
import { previewStore } from '../src/data/bookmarks'
import { Database } from '../src/data/database'
import { saveExcerpt } from '../src/data/excerpts'
import { readLibrary } from '../src/data/library'
import { openGroup, tabPages } from '../src/platform/tabs'

test('a selection creates one bookmark or reuses an existing copy without erasing earlier quotes', async () => {
  const db = new Database(crypto.randomUUID())
  const store = previewStore(db)
  const folder = await store.create({ parentId: '1', title: 'Read later' })
  const page = { title: 'Guide', url: 'https://docs.example/guide' }
  const first = await saveExcerpt(db, store, page, '点击配置', folder.id)
  const next = await saveExcerpt(db, store, { ...page, url: page.url + '#p2' }, '第二段')
  await saveExcerpt(db, store, page, '第二段')
  const { items } = await readLibrary(db, store)
  expect(items).toHaveLength(1)
  expect(items[0].parentId).toBe(folder.id)
  expect(items[0].info.excerpts.map((e) => e.text)).toEqual(['点击配置', '第二段'])
  expect(next.id).toBe(first.id)
  await expect(saveExcerpt(db, store, page, '   ')).rejects.toThrow()
})

test('pending and local PDF tabs survive capture and form a named native group in source order', async () => {
  const tabs = tabPages(
    [
      { id: 1, windowId: 9, title: 'PDF', url: 'file:///C:/a.pdf' },
      { id: 2, windowId: 9, title: 'New', url: 'about:blank', pendingUrl: 'https://example.com/' },
      { id: 3, windowId: 7, title: 'Self', url: 'chrome-extension://test/index.html' },
    ],
    'chrome-extension://test/'
  )
  const opened: string[] = []
  let native: { name?: string; ids?: number[] } = {}
  const result = await openGroup('研究资料', tabs, {
    tabs: {
      create: async ({ url }: { url: string }) => ({ id: opened.push(url) + 10 }),
      group: async ({ tabIds }: { tabIds: number[] }) => {
        native.ids = tabIds
        return 9
      },
    },
    tabGroups: {
      update: async (_id: number, options: { title: string }) => {
        native.name = options.title
      },
    },
  } as unknown as typeof chrome)
  expect(opened).toEqual(['file:///C:/a.pdf', 'https://example.com/'])
  expect(native).toEqual({ name: '研究资料', ids: [11, 12] })
  expect(result).toBe(2)
})

test('separate hash-routed views retain their own highlights and do not truncate query values', async () => {
  const db = new Database(crypto.randomUUID()),
    store = previewStore(db)
  const page = { title: 'Reader', url: 'https://docs.test/?q=:~:text=param#/first:~:text=prior' }
  await saveExcerpt(db, store, page, 'First')
  await saveExcerpt(db, store, { ...page, url: page.url.replace('first', 'second') }, 'Second')
  const items = (await readLibrary(db, store)).items
  expect(items.map((item) => item.url)).toEqual([
    'https://docs.test/?q=:~:text=param#/first',
    'https://docs.test/?q=:~:text=param#/second',
  ])
})
