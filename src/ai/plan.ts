import type { Bookmark, Library } from '../core/tree'
import type { Proposal } from './tasks'

interface Step {
  key: string
  item: Bookmark
}
export interface Move extends Step {
  kind: 'move'
  baseId: string
  create: string[]
  path: string[]
}
export interface Rename extends Step {
  kind: 'rename'
  title: string
}
export type Change = Move | Rename

export function planChanges(lib: Library, proposals: Proposal[], root: string) {
  const result: Change[] = []
  for (const { item, folder, title } of proposals) {
    if (item.readOnly || (root && !item.ancestors.includes(root))) continue
    const scope = root || item.ancestors[0]
    const start = lib.folders.find((f) => f.id === scope && !f.readOnly)
    if (!start) continue
    let base = start
    const create = [...folder]
    if (create[0] === base.title) create.shift()
    while (create.length) {
      const parent: string = base.id
      const child = lib.folders.find((f) => f.parentId === parent && f.title === create[0] && !f.readOnly)
      if (!child) break
      base = child
      create.shift()
    }
    if (folder.length && (create.length || item.parentId !== base.id)) {
      result.push({
        key: item.id + ':move',
        item,
        kind: 'move',
        baseId: base.id,
        create,
        path: [...base.path, ...create],
      })
    }
    if (title && title !== item.title) result.push({ key: item.id + ':rename', item, kind: 'rename', title })
  }
  return result
}
