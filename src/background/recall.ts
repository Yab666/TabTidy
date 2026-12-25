import { eligible, suppressed, type Suggestion } from '../core/recall'
import { database as db } from '../data/database'
import { preferences, updatePreferences } from '../data/preferences'
import { backgroundEngine } from '../platform/offscreen'

interface Ticket {
  documentId: string
  expires: number
  entries: Pick<Suggestion, 'id' | 'url' | 'anchor' | 'offline'>[]
}
type Request = { action: 'match' | 'mute' | 'close' | 'open' | 'read'; query?: string; id?: string }

function ticketKey(tab: number) {
  return 'recall:' + tab
}

chrome.tabs.onRemoved.addListener((id) => {
  void chrome.storage.session.remove(ticketKey(id))
})

export async function handleRecall(request: Request, sender: chrome.runtime.MessageSender) {
  if (!sender.documentId || !sender.url || sender.tab?.id === undefined) return null
  // Chromium can keep sender.url at the initial script URL after pushState.
  // Only use the browser-reported top-level URL within that same origin.
  const url = sender.tab.url || sender.url
  const page = new URL(url)
  if (page.origin !== new URL(sender.url).origin) return null
  const host = page.hostname
  const key = ticketKey(sender.tab.id)
  const prefs = await preferences(db)
  if (suppressed(host, prefs)) return null
  const ticket = (await chrome.storage.session.get(key))[key] as Ticket | undefined
  const documentId = sender.documentId + '\0' + url
  const same = ticket?.documentId === documentId
  if (request.action === 'match') {
    if (same || typeof request.query !== 'string' || !eligible(request.query)) return null
    const matches = await backgroundEngine({ kind: 'recall', query: request.query, url })
    if (!matches.length || suppressed(host, await preferences(db))) return null
    const issued: Ticket = {
      documentId,
      expires: Date.now() + 60 * 60 * 1000,
      entries: matches.map(({ id, url, anchor, offline }) => ({ id, url, anchor, offline })),
    }
    await chrome.storage.session.set({ [key]: issued })
    return {
      matches: matches.map(({ id, title, snippet, offline }) => ({
        id,
        title: title.slice(0, 240),
        snippet,
        offline,
      })),
      theme: prefs.theme,
      en: prefs.locale === 'en',
    }
  }
  if (!same || ticket.expires < Date.now()) return null
  if (request.action === 'mute') {
    await updatePreferences(db, (value) => ({ mutedSites: [...new Set([...value.mutedSites, host])] }))
    return true
  }
  if (request.action === 'close') {
    await updatePreferences(db, { recallUntil: Date.now() + 30 * 60 * 1000 })
    return true
  }
  if (request.action !== 'open' && request.action !== 'read') return null
  const entry = ticket.entries.find((item) => item.id === request.id)
  if (!entry || (request.action === 'read' && !entry.offline)) return null
  const [item] = await chrome.bookmarks.get(entry.id)
  if (item.url !== entry.url) return null
  const destination =
    request.action === 'read'
      ? chrome.runtime.getURL('index.html#library?read=' + encodeURIComponent(entry.id))
      : entry.anchor
  await chrome.tabs.create({ url: destination })
  return true
}
