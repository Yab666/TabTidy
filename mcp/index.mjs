import { stat, readFile } from 'node:fs/promises'
import { createEngine, resolveHit } from '../src/engine/engine.mjs'
import { textFragment } from '../src/core/text-fragment.mjs'

const wasm = new URL('../public/wasm/tabtidy_engine.wasm', import.meta.url)
const string = (value) => typeof value === 'string'
const strings = (list) => Array.isArray(list) && list.every(string)
const compare = (value) => value.trim().toLowerCase()

function buildLibrary(data) {
  if (
    data?.format !== 'TabTidy MCP' ||
    data.version !== 1 ||
    !Array.isArray(data.bookmarks) ||
    !Array.isArray(data.folders)
  )
    throw new Error('format')
  const ids = new Set()
  const folders = new Map()
  const roots = []
  const paths = new Map()
  for (const { id, title, parentId } of data.folders) {
    if (!string(id) || !id || ids.has(id) || !string(title)) throw new Error('folder')
    ids.add(id)
    const parent = folders.get(parentId)
    if (parentId !== null && !parent) throw new Error('parent')
    const path = [...(paths.get(parentId) ?? []), id]
    if (path.length > 256) throw new Error('depth')
    paths.set(id, path)
    const node = { id, title, count: 0, directCount: 0, children: [] }
    ;(parent?.children ?? roots).push(node)
    folders.set(id, node)
  }
  const items = data.bookmarks.map(({ id, title, url, parentId, info }) => {
    const folder = folders.get(parentId)
    if (!folder || !string(id) || !id || ids.has(id) || !string(title) || !string(url))
      throw new Error('entry')
    const parsed = new URL(url)
    if (
      !['http:', 'https:', 'file:', 'chrome:', 'edge:', 'ftp:', 'about:'].includes(parsed.protocol) ||
      parsed.username ||
      parsed.password
    )
      throw new Error('url')
    if (
      !strings(info.tags) ||
      !strings(info.keywords) ||
      !string(info.note) ||
      !string(info.summary) ||
      !Array.isArray(info.excerpts) ||
      !info.excerpts.every((q) => string(q.text) && q.text.trim() && Number.isFinite(q.created)) ||
      (info.page && ![info.page.title, info.page.text, info.page.description].every(string))
    )
      throw new Error('metadata')
    ids.add(id)
    const ancestors = paths.get(parentId)
    folder.directCount++
    const path = ancestors.map((key) => {
      const node = folders.get(key)
      node.count++
      return node.title
    })
    return { id, title, url, info, ancestors, path }
  })
  return { roots, items }
}

export function openIndex(path) {
  let signature
  let index
  return async () => {
    const { size, mtimeNs, ino } = await stat(path, { bigint: true })
    const key = [size, mtimeNs, ino].join('-')
    if (signature !== key) {
      const data = JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''))
      const library = buildLibrary(data)
      const engine = await createEngine(await readFile(wasm))
      engine.rebuild(library.items)
      index = { ...library, engine }
      signature = key
    }
    return index
  }
}

function identity(item) {
  return { id: item.id, title: item.title, url: item.url, folder: item.path }
}

function passage(text, query) {
  const position = text.toLowerCase().indexOf(query.toLowerCase())
  const start = Math.max(0, position - 40)
  return (start ? '…' : '') + text.slice(start, start + 220) + (start + 220 < text.length ? '…' : '')
}

export function callTool({ roots, items, engine }, name, args) {
  const { query = '', folder, tag, limit = 10 } = args
  if (name === 'list_folders') return { folders: roots, count: items.length }
  if (name === 'read_bookmark_snapshot') {
    const found = items.filter((b) => (args.id ? b.id === args.id : b.url === args.url))
    if (!found.length) throw new Error('No matching bookmark.')
    if (found.length > 1) throw new Error('Multiple bookmarks use this URL. Choose a bookmark by ID.')
    const item = found[0]
    const page = item.info.page
    return {
      ...identity(item),
      available: !!page?.text,
      text: page?.text ?? '',
      savedTitle: page?.title,
      capturedAt: page?.capturedAt,
      source: page?.source,
      highlights: item.info.excerpts.map((q) => ({
        text: q.text,
        created: q.created,
        anchor: textFragment(item.url, q.text),
      })),
    }
  }
  if (name === 'list_highlights') {
    const highlights = []
    for (const item of items) {
      for (const q of item.info.excerpts) {
        if (query && !q.text.toLowerCase().includes(compare(query))) continue
        highlights.push({
          ...identity(item),
          text: q.text,
          created: q.created,
          anchor: textFragment(item.url, q.text),
        })
      }
    }
    return { highlights: highlights.sort((a, b) => b.created - a.created).slice(0, limit) }
  }
  const mask =
    folder || tag
      ? Uint8Array.from(items, (b) =>
          Number(
            (!folder ||
              b.ancestors.includes(folder) ||
              b.path.some((part) => compare(part) === compare(folder)) ||
              (compare(b.path.join('/')) + '/').startsWith(compare(folder).replace(/\/+$/, '') + '/')) &&
              (!tag || b.info.tags.some((t) => compare(t) === compare(tag)))
          )
        )
      : undefined
  return {
    matches: engine.search(query, { limit, mask }).map((match) => {
      const item = items[match.row]
      const hit = resolveHit(item, match)
      const source = item.info.excerpts[0]?.text || item.info.page?.text || item.info.summary
      const snippet =
        ['body', 'excerpt'].includes(match.source) || !source ? hit.snippet : passage(source, query)
      return {
        ...identity(item),
        score: hit.score,
        source: hit.source,
        snippet,
        tags: item.info.tags,
        anchor: hit.excerpt && textFragment(item.url, hit.excerpt.text),
      }
    }),
  }
}
