import 'fake-indexeddb/auto'
import { expect, test } from 'vitest'
import { planChanges } from '../src/ai/plan'
import { previewStore } from '../src/data/bookmarks'
import { Database } from '../src/data/database'
import { readLibrary } from '../src/data/library'
import { applyPlan, undoPlan } from '../src/data/operations'

test('applying only checked changes creates a shared destination once, and undo restores names and order without losing new content', async () => {
  const db = new Database(crypto.randomUUID())
  const store = previewStore(db)
  for (const i of [1, 2, 3, 4])
    await store.create({ parentId: '1', title: 'Link ' + i, url: 'https://example.org/' + i })
  const lib = await readLibrary(db, store)
  const steps = planChanges(
    lib,
    [lib.items[2], lib.items[0]].map((item) => ({ item, folder: ['Design', 'Tools'], title: 'Better' })),
    '1'
  )
  const id = await applyPlan(db, store, steps.slice(0, 3))
  const applied = await readLibrary(db, store)
  const tools = applied.folders.filter((f) => f.title === 'Tools')
  expect(tools).toHaveLength(1)
  expect(tools[0].count).toBe(2)
  expect(applied.items.map((b) => b.title)).toEqual(['Link 2', 'Link 4', 'Better', 'Link 1'])
  await store.create({ parentId: tools[0].id, title: 'Later', url: 'https://doc.example/' })
  await undoPlan(db, store, id)
  const undone = await readLibrary(db, store)
  expect(undone.items.map((b) => b.title)).toEqual(['Link 1', 'Link 2', 'Link 3', 'Link 4', 'Later'])
  expect(undone.items[4].parentId).toBe(tools[0].id)
})
