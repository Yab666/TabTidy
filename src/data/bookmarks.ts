import type { Tree, TreeNode } from '../core/tree'
import type { Database } from './database'
import { forgetMetadata } from './library'

export interface BookmarkStore {
  read(): Promise<Tree>
  create(input: { parentId: string; title: string; url?: string; index?: number }): Promise<TreeNode>
  update(id: string, changes: { title?: string; url?: string }): Promise<TreeNode>
  move(id: string, parentId: string, index?: number): Promise<TreeNode>
  remove(id: string, folder?: boolean): Promise<void>
}

function find(tree: Tree, id: string): TreeNode | undefined {
  for (const node of tree) {
    if (node.id === id) return node
    const match = node.children && find(node.children, id)
    if (match) return match
  }
}

export function previewStore(db: Database, english = false): BookmarkStore {
  const initial: Tree = [
    {
      id: '0',
      title: '',
      children: [
        { id: '1', title: english ? 'Bookmarks bar' : '收藏夹栏', folderType: 'bookmarks-bar', children: [] },
        { id: '2', title: english ? 'Other bookmarks' : '其他收藏夹', folderType: 'other', children: [] },
      ],
    },
  ]
  async function modify(edit: (tree: Tree) => TreeNode) {
    let result: TreeNode
    await db.change<Tree>('preview', 'tree', (previous) => {
      const tree = previous ?? structuredClone(initial)
      result = edit(tree)
      return tree
    })
    return result!
  }
  function insert(tree: Tree, node: TreeNode, parentId: string, index?: number) {
    const parent = find(tree, parentId)
    if (!parent?.children || parent === tree[0] || find([node], parentId)) throw new Error('conflict')
    node.parentId = parentId
    parent.children.splice(index ?? parent.children.length, 0, node)
    return node
  }
  function mutable(tree: Tree, id: string) {
    const item = find(tree, id)
    if (!item?.parentId || item.folderType) throw new Error('conflict')
    return item
  }
  function detach(tree: Tree, id: string) {
    const node = mutable(tree, id)
    const siblings = find(tree, node.parentId!)!.children!
    siblings.splice(siblings.indexOf(node), 1)
    return node
  }
  return {
    read: async () => (await db.get<Tree>('preview', 'tree')) ?? structuredClone(initial),
    create: ({ title, url, parentId, index }) =>
      modify((tree) =>
        insert(
          tree,
          {
            id: crypto.randomUUID(),
            title,
            dateAdded: Date.now(),
            ...(url === undefined ? { children: [] } : { url }),
          },
          parentId,
          index
        )
      ),
    update: (id, changes) => modify((tree) => Object.assign(mutable(tree, id), changes)),
    move: (id, parentId, index) => modify((tree) => insert(tree, detach(tree, id), parentId, index)),
    remove: async (id, folder = false) => {
      const removed = await modify((tree) => {
        const node = detach(tree, id)
        if ((folder && !node.children) || (!folder && node.children?.length)) throw new Error('conflict')
        return node
      })
      await forgetMetadata(db, removed)
    },
  }
}

export function nativeStore(api = chrome.bookmarks): BookmarkStore {
  return {
    read: () => api.getTree(),
    create: (details) => api.create(details),
    update: (id, changes) => api.update(id, changes),
    move: (id, parentId, index) => api.move(id, { parentId, index }),
    remove: (id, folder) => (folder ? api.removeTree(id) : api.remove(id)),
  }
}

export const extension = !!globalThis.chrome?.bookmarks?.getTree

export function observeBookmarks(changed: () => void, api = chrome.bookmarks) {
  let importing = false
  const start = () => {
    importing = true
  }
  const create = () => {
    if (!importing) changed()
  }
  const end = () => {
    importing = false
    changed()
  }
  const handlers = [
    [api.onCreated, create],
    [api.onRemoved, changed],
    [api.onChanged, changed],
    [api.onMoved, changed],
    [api.onChildrenReordered, changed],
    [api.onImportBegan, start],
    [api.onImportEnded, end],
  ] as const
  for (const [event, listener] of handlers) event.addListener(listener)
  return () => {
    for (const [event, listener] of handlers) event.removeListener(listener)
  }
}

export function announce(change: 'tree' | 'settings' | 'release' | 'snapshots' = 'tree') {
  const channel = new BroadcastChannel('tabtidy-changes')
  channel.postMessage(change)
  channel.close()
}
