export interface PageLink {
  title: string
  url: string
}
export interface Excerpt {
  text: string
  created: number
}
export interface PageText {
  simhash?: string
  title: string
  description: string
  text: string
  source: 'dom' | 'public'
  capturedAt: number
}
export interface Info {
  tags: string[]
  keywords: string[]
  note: string
  summary: string
  pinned: boolean
  visits: number
  excerpts: Excerpt[]
  page?: PageText
}
export function emptyInfo(): Info {
  return { tags: [], keywords: [], note: '', summary: '', pinned: false, visits: 0, excerpts: [] }
}

// Older Chromium versions and the independent preview have no syncing field.
export interface TreeNode extends Omit<chrome.bookmarks.BookmarkTreeNode, 'syncing' | 'children'> {
  syncing?: boolean
  children?: TreeNode[]
}
export type Tree = TreeNode[]

interface Location {
  id: string
  title: string
  index: number
  parentId: string
  ancestors: string[]
  path: string[]
  readOnly: boolean
}
export interface Folder extends Location {
  system: boolean
  count: number
  folderType?: TreeNode['folderType']
}
export interface Bookmark extends Location {
  info: Info
  url: string
  dateAdded?: number
}
export interface Library {
  tree: Tree
  folders: Folder[]
  items: Bookmark[]
  defaultFolder: string
}

export function indexTree(tree: Tree): Library {
  const folders: Folder[] = []
  const items: Bookmark[] = []
  function visit(
    node: TreeNode,
    parentId: string,
    index: number,
    ancestors: string[],
    path: string[],
    managed: boolean
  ) {
    const { id, title, url, folderType, dateAdded } = node
    const readOnly = managed || !!node.unmodifiable || folderType === 'managed'
    const position = { id, title, parentId, index, ancestors, path, readOnly }
    if (url !== undefined) {
      items.push({ ...position, url, dateAdded, info: emptyInfo() })
      return
    }
    const folder: Folder = {
      ...position,
      path: [...path, title],
      count: 0,
      folderType,
      system: !ancestors.length || !!folderType,
    }
    folders.push(folder)
    const start = items.length
    const parents = [...ancestors, id]
    node.children?.forEach((child, i) => visit(child, id, i, parents, folder.path, readOnly))
    folder.count = items.length - start
  }
  for (const root of tree) root.children?.forEach((node, i) => visit(node, root.id, i, [], [], false))
  const bar = folders.find((f) => !f.readOnly && f.folderType === 'bookmarks-bar')
  return { tree, items, folders, defaultFolder: (bar ?? folders.find((f) => !f.readOnly))?.id ?? '' }
}

export function scope(lib: Library, id = '', direct = false) {
  if (!id) return lib.items
  return lib.items.filter((b) => (direct ? b.parentId === id : b.ancestors.includes(id)))
}
