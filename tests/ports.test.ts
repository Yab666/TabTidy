import 'fake-indexeddb/auto'
import { expect, test } from 'vitest'
import { indexTree } from '../src/core/tree'
import { observeBookmarks, previewStore } from '../src/data/bookmarks'
import { Database } from '../src/data/database'
import { editInfo, pruneMissing, readInfo } from '../src/data/library'

test('web preview starts empty, persists nested edits and rejects cycles and removal of roots', async () => {
  const db = new Database(crypto.randomUUID())
  const port = previewStore(db)
  const initial = indexTree(await port.read())
  expect(initial.items).toEqual([])
  const top = initial.defaultFolder
  const docs = await port.create({ parentId: top, title: 'Docs' })
  const js = await port.create({ parentId: docs.id, title: 'JS' })
  const book = await port.create({ parentId: top, title: 'Home', url: 'https://docs.example' })
  await port.move(book.id, js.id)
  await port.update(book.id, { title: 'API' })
  const current = indexTree(await previewStore(db).read())
  expect(current.items[0]).toMatchObject({ title: 'API', parentId: js.id, index: 0 })
  await expect(port.move(docs.id, js.id)).rejects.toThrow()
  await expect(port.remove(top, true)).rejects.toThrow()
  await port.remove(docs.id, true)
  expect(indexTree(await port.read()).items).toEqual([])
})

test('native changes are observable until unsubscribe, with one refresh after an import', () => {
  function event() {
    const listeners = new Set<() => void>()
    return {
      addListener: (fn: () => void) => listeners.add(fn),
      removeListener: (fn: () => void) => listeners.delete(fn),
      fire: () => listeners.forEach((fn) => fn()),
    }
  }
  const api = {
    onCreated: event(),
    onRemoved: event(),
    onChanged: event(),
    onMoved: event(),
    onChildrenReordered: event(),
    onImportBegan: event(),
    onImportEnded: event(),
  }
  let changes = 0
  const stop = observeBookmarks(() => changes++, api as unknown as typeof chrome.bookmarks)
  for (const e of [api.onCreated, api.onRemoved, api.onChanged, api.onMoved, api.onChildrenReordered])
    e.fire()
  expect(changes).toBe(5)
  api.onImportBegan.fire()
  api.onCreated.fire()
  api.onCreated.fire()
  api.onImportEnded.fire()
  stop()
  api.onCreated.fire()
  expect(changes).toBe(6)
})

test('recovery after a failed removal notification never drops metadata of live IDs sharing the same URL', async () => {
  const db = new Database(crypto.randomUUID())
  const port = previewStore(db)
  const url = 'https://same.example/'
  const saved = await port.create({ title: 'Kept', url, parentId: '1' })
  const live = { id: saved.id, url }
  const removed = { id: 'old-id', url }
  await editInfo(db, live, { note: 'keep' })
  await editInfo(db, removed, { note: 'remove' })
  await pruneMissing(db, port)
  expect(await readInfo(db, removed)).toBeUndefined()
  expect((await readInfo(db, live))?.note).toBe('keep')
})
