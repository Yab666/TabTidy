import { canOpen, pageIdentity, withoutTextFragment } from '../core/urls'
import type { BookmarkStore } from './bookmarks'
import type { Database } from './database'
import { editInfo, readLibrary } from './library'

import type { PageLink } from '../core/tree'

export async function saveExcerpt(
  db: Database,
  store: BookmarkStore,
  page: PageLink,
  selection: string,
  folder?: string
) {
  const text = selection.trim()
  if (!text || !canOpen(page.url) || !/^(https?|file):/i.test(page.url)) throw new Error('noSelection')
  const lib = await readLibrary(db, store)
  const url = withoutTextFragment(page.url)
  const identity = pageIdentity(url)
  const existing =
    lib.items.find((b) => b.url === url) ??
    lib.items.find((b) => {
      try {
        return pageIdentity(b.url) === identity
      } catch {
        return false
      }
    })
  const parentId = lib.folders.find((f) => !f.readOnly && f.id === folder)?.id || lib.defaultFolder
  const item = existing ?? (await store.create({ parentId, url, title: page.title || url }))
  await editInfo(db, { id: item.id, url: item.url! }, (info) => ({
    excerpts: info.excerpts.some((q) => q.text === text)
      ? info.excerpts
      : [...info.excerpts, { text, created: Date.now() }],
  }))
  return item
}
