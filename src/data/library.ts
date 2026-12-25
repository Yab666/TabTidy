import { emptyInfo, indexTree, type Bookmark, type Info, type Tree, type TreeNode } from '../core/tree'
import { normalized } from '../core/urls'
import type { Database } from './database'

export type Ref = Pick<Bookmark, 'id' | 'url'>
interface RecordInfo {
  id: string
  url: string
  info: Info
}
type Edit = Partial<Info> | ((previous: Info) => Partial<Info>)

export function editInfo(db: Database, item: Ref, edit: Edit) {
  const url = normalized(item.url)
  return db.change<RecordInfo>('metadata', [item.id, url], (previous) => {
    const info = previous?.info ?? emptyInfo()
    const patch = typeof edit === 'function' ? edit(info) : edit
    return { id: item.id, url, info: { ...info, ...patch } }
  })
}

export async function readLibrary(db: Database, source: { read(): Promise<Tree> }) {
  const [tree, metadata] = await Promise.all([source.read(), db.all<RecordInfo>('metadata')])
  const lib = indexTree(tree)
  if (!metadata.length) return lib
  const ids = new Map(lib.items.map((b) => [b.id, b]))
  for (const record of metadata) {
    const item = ids.get(record.id)
    if (item && normalized(item.url) === record.url) item.info = record.info
  }
  return lib
}

// IndexedDB sorts strings below arrays. This removes every previous URL for
// a deleted ID without touching another bookmark or its recovery snapshot.
export function forgetMetadata(db: Database, node: TreeNode) {
  const ranges: IDBKeyRange[] = []
  function collect(item: TreeNode) {
    if (item.url !== undefined) ranges.push(IDBKeyRange.bound([item.id], [item.id, []]))
    item.children?.forEach(collect)
  }
  collect(node)
  return db.removeRanges('metadata', ranges)
}

export async function pruneMissing(db: Database, source: { read(): Promise<Tree> }) {
  // Take the metadata snapshot first so a concurrent new bookmark cannot be swept.
  const records = await db.all<RecordInfo>('metadata')
  const ids = new Set(indexTree(await source.read()).items.map((item) => item.id))
  const stale = records.filter((record) => !ids.has(record.id))
  await db.removeRanges(
    'metadata',
    stale.map((record) => IDBKeyRange.only([record.id, record.url]))
  )
}

export async function readInfo(db: Database, ref: Ref) {
  return (await db.get<RecordInfo>('metadata', [ref.id, normalized(ref.url)]))?.info
}
