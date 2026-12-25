import type { PageLink } from '../core/tree'
import { canOpen } from '../core/urls'

type TabInfo = Pick<chrome.tabs.Tab, 'id' | 'windowId' | 'url' | 'pendingUrl' | 'title' | 'active'>
export function tabPages(tabs: Partial<TabInfo>[], own: string) {
  return tabs.flatMap((tab) => {
    const url = tab.pendingUrl || tab.url
    if (tab.id === undefined || !url || url.startsWith(own)) return []
    const supported = /^(?:https?|file):/i.test(url) && canOpen(url)
    if (!supported) return []
    return [
      {
        id: tab.id,
        title: tab.title || url,
        url,
        windowId: tab.windowId,
        active: tab.active,
        supported,
      },
    ]
  })
}
export type TabPage = ReturnType<typeof tabPages>[number]

export async function currentTabs() {
  return tabPages(await chrome.tabs.query({}), chrome.runtime.getURL(''))
}

export async function closeTabs(ids: number[], expected?: ReadonlyMap<number, string>) {
  if (!ids.length) return
  const selected = new Set(ids)
  const own = chrome.runtime.getURL('')
  // A page can navigate or disappear while the bookmark and its snapshot are saved.
  const live = await chrome.tabs.query({}).catch(() => [])
  const safe = tabPages(live.filter((tab) => !tab.url?.startsWith(own)), own)
    .filter(({ id, url }) => selected.has(id) && (!expected || expected.get(id) === url))
    .map(({ id }) => id)
  if (safe.length) await chrome.tabs.remove(safe).catch(() => {})
}

export async function openGroup(title: string, pages: PageLink[], api = chrome) {
  const ids: number[] = []
  for (const { url } of pages) {
    if (!canOpen(url)) continue
    try {
      const { id } = await api.tabs.create({ url, active: false })
      if (id !== undefined) ids.push(id)
    } catch {
      /* Browser policy can prevent opening certain internal pages. */
    }
  }
  if (!ids.length) throw new Error('cannotOpen')
  const group = await api.tabs.group({ tabIds: ids as [number, ...number[]] })
  await api.tabGroups.update(group, { title, color: 'blue' })
  return ids.length
}
