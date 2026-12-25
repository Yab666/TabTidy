import { indexTree, type Info, type Library, type Tree } from '../core/tree'
import type { BookmarkStore } from './bookmarks'
import type { Database } from './database'
import { editInfo } from './library'

export type Reason =
  | 'manual'
  | 'organize'
  | 'duplicates'
  | 'tracking'
  | 'dead'
  | 'remove'
  | 'import'
  | 'enhance'
export interface Snapshot {
  id: string
  created: number
  reason: Reason
  tree: Tree
  count: number
  metadata: { id: string; info: Info }[]
}

export type SnapshotSummary = Pick<Snapshot, 'created' | 'id' | 'count' | 'reason'>

export async function listSnapshots(db: Database): Promise<SnapshotSummary[]> {
  const keys = await db.indexKeys<[number, string, number, Reason]>('snapshots', 'summary')
  return keys.map(([created, id, count, reason]) => ({ created, id, count, reason }))
}

export async function deleteSnapshot(db: Database, id: string) {
  await db.removeRanges('snapshots', [IDBKeyRange.only(id)])
  const keys = ['undo-' + id, 'clean-' + id]
  if (!(await listSnapshots(db)).length) keys.push('restored-ids')
  await db.removeRanges(
    'settings',
    keys.map((k) => IDBKeyRange.only(k))
  )
}

export async function saveSnapshot(db: Database, library: Library, reason: Reason) {
  const metadata = library.items
    .filter(
      ({ info: m }) =>
        m.tags.length ||
        m.keywords.length ||
        m.note ||
        m.summary ||
        m.visits ||
        m.pinned ||
        m.excerpts.length ||
        m.page
    )
    .map(({ id, info }) => ({ id, info }))
  const snapshot: Snapshot = {
    id: crypto.randomUUID(),
    created: Date.now(),
    reason,
    count: library.items.length,
    tree: library.tree,
    metadata,
  }
  await db.change('snapshots', snapshot.id, () => snapshot)
  return snapshot
}

export async function restoreMissing(db: Database, store: BookmarkStore, id: string) {
  const backup = await db.get<Snapshot>('snapshots', id)
  if (!backup) throw new Error('conflict')
  const current = indexTree(await store.read())
  const counts = new Map(current.folders.map((folder) => [folder.id, 0]))
  for (const item of [...current.items, ...current.folders])
    counts.set(item.parentId, (counts.get(item.parentId) ?? 0) + 1)
  const live = new Set([...current.folders, ...current.items].map((n) => n.id))
  const info = new Map(backup.metadata.map((b) => [b.id, b.info]))
  // A later snapshot may also refer to a node recreated under a fresh ID.
  const replacements = await db.get<Record<string, string>>('settings', 'restored-ids')
  const mapping = new Map(Object.entries(replacements ?? {}))
  const changed = new Map<string, string>()
  function latest(id: string) {
    const seen = new Set<string>()
    while (mapping.has(id) && !seen.has(id) && !live.has(id)) {
      seen.add(id)
      id = mapping.get(id)!
    }
    return id
  }
  let added = 0
  // Walk in original sibling order. Browser-created nodes receive fresh IDs.
  async function restore(children: Tree, parent?: string) {
    for (const [index, node] of children.entries()) {
      if (node.unmodifiable || node.folderType === 'managed') continue
      const previousId = latest(node.id)
      let target = previousId
      if (!live.has(target)) {
        if (!parent || node.folderType) {
          target =
            current.folders.find(
              (f) => f.system && !f.readOnly && f.folderType === node.folderType && f.title === node.title
            )?.id || current.defaultFolder
          if (!target) throw new Error('readOnly')
        } else {
          const length = counts.get(parent) ?? 0
          const created = await store.create({
            title: node.title,
            url: node.url,
            parentId: parent,
            index: Math.min(index, length),
          })
          counts.set(parent, length + 1)
          target = created.id
          if (node.url !== undefined) added++
        }
        mapping.set(previousId, target)
        changed.set(previousId, target)
      }
      if (node.url !== undefined && !live.has(target) && info.has(node.id)) {
        await editInfo(db, { id: target, url: node.url }, info.get(node.id)!)
      }
      if (node.children) await restore(node.children, target)
    }
  }
  try {
    for (const root of backup.tree) await restore(root.children ?? [])
  } finally {
    if (changed.size) {
      await db.change<Record<string, string>>('settings', 'restored-ids', (old) => ({
        ...old,
        ...Object.fromEntries(changed),
      }))
    }
  }
  return added
}
