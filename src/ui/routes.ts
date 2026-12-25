import { useSyncExternalStore } from 'react'

function listen(refresh: () => void) {
  window.addEventListener('hashchange', refresh)
  return () => window.removeEventListener('hashchange', refresh)
}
const hash = () => window.location.hash
export type View = 'library' | 'assistant' | 'health' | 'tabs' | 'settings'
const views = new Set<View>(['library', 'assistant', 'health', 'tabs', 'settings'])

export function useRoute() {
  const value = useSyncExternalStore(listen, hash)
  const [path, query] = value.slice(1).split('?')
  const [raw, id] = path.split('/')
  const view = views.has(raw as View) ? (raw as View) : 'library'
  let folder = ''
  if (view === 'library' && id) {
    try {
      folder = decodeURIComponent(id)
    } catch {
      /* An invalid fragment opens the root. */
    }
  }
  const params = new URLSearchParams(query)
  return { view, folder, tag: params.get('tag') ?? '', section: view === 'library' ? '' : (id ?? ''), params }
}
export function libraryPath(id = '', tag = '') {
  return (
    '#library' + (id ? '/' + encodeURIComponent(id) : '') + (tag ? '?tag=' + encodeURIComponent(tag) : '')
  )
}
