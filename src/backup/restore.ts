import type { BookmarkStore } from '../data/bookmarks'
import type { Database } from '../data/database'
import { editInfo, readLibrary } from '../data/library'
import { saveSnapshot } from '../data/snapshots'
import { validate, type Portable } from './format'

export async function importInto(db: Database, store: BookmarkStore, parentId: string, source: Portable[]) {
  const nodes = validate(source)
  const live = await readLibrary(db, store)
  if (!live.folders.some((f) => f.id === parentId && !f.readOnly)) throw new Error('readOnly')
  await saveSnapshot(db, live, 'import')
  let count = 0
  async function add(items: Portable[], folder: string) {
    for (const { title, url, children, info } of items) {
      const created = await store.create({ title, url, parentId: folder })
      if (children) await add(children, created.id)
      if (created.url) {
        count++
        if (info) await editInfo(db, { id: created.id, url: created.url }, info)
      }
    }
  }
  await add(nodes, parentId)
  return count
}
