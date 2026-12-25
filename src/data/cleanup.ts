import { indexTree, type Bookmark } from '../core/tree'
import { cleanUrl, normalized } from '../core/urls'
import type { BookmarkStore } from './bookmarks'
import type { Database } from './database'
import { readLibrary } from './library'
import { saveSnapshot, type Snapshot } from './snapshots'

export function unchanged(before: Bookmark, now?: Bookmark) {
  return (
    now &&
    !now.readOnly &&
    now.url === before.url &&
    now.parentId === before.parentId &&
    now.title === before.title
  )
}

export async function cleanup(
  db: Database,
  store: BookmarkStore,
  reason: 'duplicates' | 'tracking' | 'dead' | 'remove',
  targets: Bookmark[]
) {
  const lib = await readLibrary(db, store)
  const selected = new Set(targets.map((b) => b.id))
  const current = new Map(lib.items.map((b) => [b.id, b]))
  if (
    !targets.length ||
    targets.length !== selected.size ||
    targets.some((b) => !unchanged(b, current.get(b.id)))
  ) {
    throw new Error('conflict')
  }
  if (reason === 'duplicates') {
    const kept = new Set(lib.items.filter((b) => !selected.has(b.id)).map((b) => normalized(b.url)))
    if (targets.some((b) => !kept.has(normalized(b.url)))) throw new Error('conflict')
  }
  const snapshot = await saveSnapshot(db, lib, reason)
  if (reason === 'tracking') await db.change('settings', 'clean-' + snapshot.id, () => [...selected])
  for (const b of targets) {
    if (reason === 'tracking') await store.update(b.id, { url: cleanUrl(b.url) })
    else await store.remove(b.id)
  }
  return snapshot
}

export async function restoreTracking(db: Database, store: BookmarkStore, id: string) {
  const [snapshot, ids, live] = await Promise.all([
    db.get<Snapshot>('snapshots', id),
    db.get<string[]>('settings', 'clean-' + id),
    readLibrary(db, store),
  ])
  if (!snapshot || !ids) throw new Error('conflict')
  const wanted = new Set(ids)
  const current = new Map(live.items.map((b) => [b.id, b]))
  let count = 0
  for (const item of indexTree(snapshot.tree).items) {
    if (!wanted.has(item.id)) continue
    const existing = current.get(item.id)
    if (!existing || existing.readOnly || existing.url !== cleanUrl(item.url)) continue
    await store.update(item.id, { url: item.url })
    count++
  }
  await db.change('settings', 'clean-' + id, () => undefined)
  return count
}
