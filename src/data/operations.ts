import type { Change } from '../ai/plan'
import { indexTree } from '../core/tree'
import type { BookmarkStore } from './bookmarks'
import { unchanged } from './cleanup'
import type { Database } from './database'
import { readLibrary } from './library'
import { saveSnapshot, type Snapshot } from './snapshots'

interface Entry {
  id: string
  parentId?: string
  title?: string
}
export interface Journal {
  changes: Entry[]
  folders: string[]
}
export const journalKey = (id: string) => 'undo-' + id

export async function applyPlan(
  db: Database,
  store: BookmarkStore,
  steps: Change[],
  progress?: (n: number) => void
) {
  const lib = await readLibrary(db, store)
  const current = new Map(lib.items.map((b) => [b.id, b]))
  const destinations = new Map(lib.folders.filter((f) => !f.readOnly).map((f) => [f.id, f]))
  for (const step of steps) {
    if (!unchanged(step.item, current.get(step.item.id))) throw new Error('conflict')
    if (step.kind === 'move') {
      const base = destinations.get(step.baseId)
      if (!base || JSON.stringify([...base.path, ...step.create]) !== JSON.stringify(step.path))
        throw new Error('conflict')
    }
  }
  if (!steps.length) throw new Error('nothingSelected')
  const snapshot = await saveSnapshot(db, lib, 'organize')
  const journal: Journal = { changes: [], folders: [] }
  const persist = () => db.change('settings', journalKey(snapshot.id), () => journal)
  const folders = new Map<string, string>()
  for (const folder of lib.folders) {
    if (!folder.readOnly) folders.set(JSON.stringify([folder.parentId, folder.title]), folder.id)
  }
  for (const [i, step] of steps.entries()) {
    const id = step.item.id
    let entry = journal.changes.find((row) => row.id === id)
    if (!entry) {
      entry = { id }
      journal.changes.push(entry)
    }
    if (step.kind === 'rename') {
      await store.update(id, { title: step.title })
      entry.title = step.title
    } else {
      let parentId = step.baseId
      for (const title of step.create) {
        const key = JSON.stringify([parentId, title])
        let folder = folders.get(key)
        if (!folder) {
          folder = (await store.create({ parentId, title })).id
          journal.folders.push(folder)
          folders.set(key, folder)
          await persist()
        }
        parentId = folder
      }
      await store.move(id, parentId)
      entry.parentId = parentId
    }
    await persist()
    progress?.(i + 1)
  }
  return snapshot.id
}

export async function undoPlan(db: Database, store: BookmarkStore, id: string) {
  const [snapshot, journal, tree] = await Promise.all([
    db.get<Snapshot>('snapshots', id),
    db.get<Journal>('settings', journalKey(id)),
    store.read(),
  ])
  if (!snapshot || !journal) throw new Error('conflict')
  const previous = indexTree(snapshot.tree)
  const live = indexTree(tree)
  const counts = new Map(live.folders.map((folder) => [folder.id, 0]))
  for (const item of [...live.items, ...live.folders]) {
    counts.set(item.parentId, (counts.get(item.parentId) ?? 0) + 1)
  }
  const jobs = journal.changes
    .map((after) => {
      const b = previous.items.find((x) => x.id === after.id)
      const now = live.items.find((x) => x.id === after.id)
      if (
        !b ||
        !now ||
        now.readOnly ||
        b.url !== now.url ||
        (after.parentId && ![after.parentId, b.parentId].includes(now.parentId)) ||
        (after.title && ![after.title, b.title].includes(now.title))
      )
        throw new Error('conflict')
      return { before: b, now, after }
    })
    .sort((a, b) => a.before.index - b.before.index)

  for (const { before, now, after } of jobs) {
    if (after.parentId && now.parentId !== before.parentId) {
      const length = counts.get(before.parentId)
      if (length === undefined) throw new Error('conflict')
      await store.move(before.id, before.parentId, Math.min(before.index, length))
      counts.set(before.parentId, length + 1)
      counts.set(now.parentId, (counts.get(now.parentId) ?? 1) - 1)
    }
    if (after.title && now.title !== before.title) await store.update(before.id, { title: before.title })
  }
  for (const folder of [...journal.folders].reverse()) {
    // Non-recursive remove fails safely if the user has added something.
    try {
      await store.remove(folder)
    } catch {
      /* Keep nonempty folders. */
    }
  }
  await db.change('settings', journalKey(id), () => undefined)
}
