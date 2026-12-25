import 'fake-indexeddb/auto'
import { expect, test } from 'vitest'
import { previewStore } from '../src/data/bookmarks'
import { cleanup, restoreTracking } from '../src/data/cleanup'
import { Database } from '../src/data/database'
import { editInfo, readLibrary } from '../src/data/library'
import type { Snapshot } from '../src/data/snapshots'
import { deleteSnapshot, listSnapshots, restoreMissing, saveSnapshot } from '../src/data/snapshots'

test('restoring a deleted subtree preserves duplicate links, quotes and newer additions, including on a repeated restore', async () => {
  const db = new Database(crypto.randomUUID())
  const port = previewStore(db)
  const folder = await port.create({ parentId: '1', title: 'Old' })
  const props = { parentId: folder.id, title: 'Read', url: 'https://a.test/' }
  const first = await port.create(props)
  await port.create(props)
  await editInfo(db, { id: first.id, url: props.url }, { excerpts: [{ text: 'Key fact', created: 1 }] })
  const copy = await saveSnapshot(db, await readLibrary(db, port), 'manual')
  await port.remove(folder.id, true)
  await port.create({ parentId: '1', title: 'New', url: 'https://b.test/' })
  expect(await restoreMissing(db, port, copy.id)).toBe(2)
  expect(await restoreMissing(db, port, copy.id)).toBe(0)
  const current = await readLibrary(db, port)
  expect(current.items.map((b) => b.title)).toEqual(['Read', 'Read', 'New'])
  expect(current.items[0].info.excerpts[0].text).toBe('Key fact')
  expect(current.items[0].id).not.toBe(first.id)
})

test('cleanup refuses to remove every duplicate or a changed URL and backs up before the first native delete', async () => {
  const db = new Database(crypto.randomUUID())
  const port = previewStore(db)
  await port.create({ parentId: '1', title: 'A', url: 'https://doc.test/?utm_source=a' })
  await port.create({ parentId: '2', title: 'B', url: 'https://doc.test' })
  const { items } = await readLibrary(db, port)
  await expect(cleanup(db, port, 'duplicates', items)).rejects.toThrow('conflict')
  await cleanup(db, port, 'duplicates', [items[1]])
  const [snapshot] = await db.all<Snapshot>('snapshots')
  expect(snapshot.count).toBe(2)
  expect((await readLibrary(db, port)).items).toHaveLength(1)
  await cleanup(db, port, 'tracking', [items[0]])
  expect((await readLibrary(db, port)).items[0].url).toBe('https://doc.test/')
  await expect(cleanup(db, port, 'dead', [items[0]])).rejects.toThrow('conflict')
})

test('undo URL cleaning only touches the selected entries that still have their cleaned URL', async () => {
  const db = new Database(crypto.randomUUID()),
    port = previewStore(db)
  await port.create({ parentId: '1', title: 'A', url: 'https://shop.test/?spm=123' })
  await port.create({ parentId: '1', title: 'B', url: 'https://shop.test/?utm_term=123' })
  const { items } = await readLibrary(db, port)
  const copy = await cleanup(db, port, 'tracking', [items[0]])
  await port.update(items[1].id, { url: 'https://shop.test/' })
  expect(await restoreTracking(db, port, copy.id)).toBe(1)
  expect((await readLibrary(db, port)).items.map((b) => b.url)).toEqual([items[0].url, 'https://shop.test/'])
})

test('deleting a folder removes only its live metadata and restore retains keyword-only entries', async () => {
  const db = new Database(crypto.randomUUID())
  const port = previewStore(db)
  const url = 'https://sample.test/'
  const folder = await port.create({ title: 'Inside', parentId: '1' })
  const old = await port.create({ parentId: folder.id, title: 'Old', url })
  const safe = await port.create({ parentId: '2', title: 'Safe', url })
  await editInfo(db, { id: old.id, url: 'https://past.test/' }, { note: 'Previous page' })
  await editInfo(db, { id: old.id, url }, { keywords: ['图片处理'] })
  await editInfo(db, { id: safe.id, url }, { note: 'Keep' })
  const copy = await saveSnapshot(db, await readLibrary(db, port), 'remove')
  await port.remove(folder.id, true)
  const live = await db.all<{ id: string }>('metadata')
  expect(live.map((row) => row.id)).toEqual([safe.id])
  await restoreMissing(db, port, copy.id)
  expect((await readLibrary(db, port)).items.find((i) => i.title === 'Old')?.info.keywords).toEqual([
    '图片处理',
  ])
})

test('restoring a second snapshot follows replacement browser IDs instead of duplicating a restored subtree', async () => {
  const db = new Database(crypto.randomUUID())
  const port = previewStore(db)
  const folder = await port.create({ parentId: '1', title: 'Shared' })
  await port.create({ parentId: folder.id, title: 'Reading', url: 'https://docs.test/' })
  const first = await saveSnapshot(db, await readLibrary(db, port), 'manual')
  const second = await saveSnapshot(db, await readLibrary(db, port), 'remove')
  await port.remove(folder.id, true)
  expect(await restoreMissing(db, port, second.id)).toBe(1)
  expect(await restoreMissing(db, port, first.id)).toBe(0)
  const now = await readLibrary(db, port)
  const later = await saveSnapshot(db, now, 'manual')
  await port.remove(now.items[0].id)
  expect(await restoreMissing(db, port, later.id)).toBe(1)
  expect(await restoreMissing(db, port, second.id)).toBe(0)
  expect((await readLibrary(db, port)).items).toHaveLength(1)
})

test('metadata-only snapshot listing also indexes backups already in a version 1 database', async () => {
  const name = crypto.randomUUID()
  const opened = indexedDB.open(name, 1)
  opened.onupgradeneeded = () => {
    for (const store of ['metadata', 'snapshots', 'settings', 'preview'])
      opened.result.createObjectStore(store)
  }
  await new Promise<void>((resolve, reject) => {
    opened.onerror = () => reject(opened.error)
    opened.onsuccess = () => {
      const tx = opened.result.transaction('snapshots', 'readwrite')
      tx.objectStore('snapshots').put(
        {
          id: 'prior',
          created: 42,
          reason: 'manual',
          count: 1,
          tree: [],
          metadata: [{ info: { note: 'private' } }],
        },
        'prior'
      )
      tx.oncomplete = () => {
        opened.result.close()
        resolve()
      }
    }
  })
  const db = new Database(name)
  expect(await listSnapshots(db)).toEqual([{ id: 'prior', created: 42, reason: 'manual', count: 1 }])
  expect((await db.get<Snapshot>('snapshots', 'prior'))?.metadata[0].info.note).toBe('private')
  for (const key of ['undo-prior', 'clean-prior', 'restored-ids'])
    await db.change('settings', key, () => ['example'])
  await deleteSnapshot(db, 'prior')
  expect(await listSnapshots(db)).toEqual([])
  expect(await db.all('settings')).toEqual([])
})
