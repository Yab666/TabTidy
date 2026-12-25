import { emptyInfo, type Info, type Library, type Tree } from '../core/tree'
import { canOpen } from '../core/urls'

export interface Portable {
  title: string
  url?: string
  children?: Portable[]
  info?: Info
}

export function backupNodes(lib: Library) {
  const metadata = new Map(lib.items.map((b) => [b.id, b.info]))
  function serialize(tree: Tree): Portable[] {
    return tree
      .filter((node) => node.url === undefined || canOpen(node.url))
      .map((node) => {
        const title = node.title
        if (node.url === undefined) return { title, children: serialize(node.children ?? []) }
        const { tags, summary, note, visits, pinned, excerpts, keywords } =
          metadata.get(node.id) ?? emptyInfo()
        return { title, url: node.url, info: { tags, summary, note, visits, pinned, excerpts, keywords } }
      })
  }
  return serialize(lib.tree.flatMap((root) => root.children ?? []))
}

export function exportJson(lib: Library) {
  return JSON.stringify(
    { format: 'TabTidy', version: 1, created: new Date().toISOString(), nodes: backupNodes(lib) },
    null,
    2
  )
}

export function validate(nodes: unknown, depth = 0): Portable[] {
  if (!Array.isArray(nodes) || depth > 100) throw new Error('badBackup')
  const strings = (v: unknown) => (Array.isArray(v) ? v.filter((s) => typeof s === 'string') : [])
  return nodes.map((node) => {
    if (typeof node?.title !== 'string') throw new Error('badBackup')
    const title = node.title
    if (node.url === undefined) return { title, children: validate(node.children, depth + 1) }
    if (typeof node.url !== 'string' || !canOpen(node.url)) throw new Error('badBackup')
    const m = node.info
    const info: Info = {
      tags: strings(m?.tags),
      keywords: strings(m?.keywords),
      pinned: m?.pinned === true,
      visits: Number.isSafeInteger(m?.visits) && m.visits >= 0 ? m.visits : 0,
      note: typeof m?.note === 'string' ? m.note : '',
      summary: typeof m?.summary === 'string' ? m.summary : '',
      excerpts: Array.isArray(m?.excerpts)
        ? m.excerpts.flatMap((q: { text?: unknown; created?: unknown }) =>
            typeof q?.text === 'string' && typeof q.created === 'number'
              ? [{ text: q.text, created: q.created }]
              : []
          )
        : [],
    }
    return { title, url: node.url, info }
  })
}

export function importJson(text: string): Portable[] {
  let data
  try {
    data = JSON.parse(text)
  } catch {
    throw new Error('badBackup')
  }
  if (data?.format === 'TabTidy' && data.version === 1) return validate(data.nodes)
  // Legacy workspaces kept notes by URL or directly on a tab. Ignore settings and history.
  if ([1, 2, 3].includes(data?.schemaVersion) && Array.isArray(data.spaces)) {
    const links = (items: unknown) => {
      if (!Array.isArray(items)) throw new Error('badBackup')
      return items.map((item) => {
        const note = data.notes?.[item?.url] ?? item?.note
        return { title: item?.title, url: item?.url, info: { note } }
      })
    }
    return validate([
      ...data.spaces.map((s: { name: string; items: unknown[] }) => ({
        title: s?.name,
        children: links(s?.items),
      })),
      ...links(data.links ?? []),
    ])
  }
  throw new Error('badBackup')
}

export function countLinks(nodes: Portable[]): number {
  return nodes.reduce((n, b) => n + (b.url ? 1 : countLinks(b.children ?? [])), 0)
}
