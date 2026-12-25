import { readPage } from '../background/article'
import { probe } from '../core/health'
import type { Bookmark, PageText } from '../core/tree'
import type { Drift } from '../engine/engine.mjs'

// Chromium's manual Fetch redirect is opaque. Observe just the Location on
// our own GET, then let probe validate the next URL before contacting it.
const fetchHop: typeof fetch = async (input, init) => {
  if (typeof input !== 'string' || !globalThis.chrome?.webRequest) return fetch(input, init)
  const url = new URL(input)
  url.hash = ''
  let redirect: Response | undefined
  const listener = (event: chrome.webRequest.WebResponseHeadersDetails) => {
    if (
      event.initiator !== location.origin ||
      event.url !== url.href ||
      event.method !== 'GET' ||
      ![301, 302, 303, 307, 308].includes(event.statusCode)
    )
      return
    const target = event.responseHeaders?.find((header) => header.name.toLowerCase() === 'location')?.value
    if (target) redirect = new Response(null, { status: event.statusCode, headers: { location: target } })
  }
  const headers = chrome.webRequest.onHeadersReceived
  headers.addListener(
    listener,
    {
      urls: [url.protocol + '//' + url.hostname + '/*'],
      types: ['xmlhttprequest'],
    },
    ['responseHeaders']
  )
  try {
    const response = await fetch(url.href, init)
    return response.type === 'opaqueredirect' && redirect ? redirect : response
  } finally {
    headers.removeListener(listener)
  }
}

export function checkBookmark(
  item: Bookmark,
  signal: AbortSignal,
  compare: (item: Bookmark, current: PageText) => Promise<Drift>
) {
  return probe(item.url, signal, fetchHop, async (response, finalUrl) => {
    const current = await readPage(response, 16000)
    const drift = await compare(item, current)
    if (!drift.reason) return
    const host = new URL(finalUrl).hostname
    return {
      currentTitle: current.title,
      reason: drift.reason,
      distance: item.info.page ? drift.distance : undefined,
      host: host !== new URL(item.url).hostname ? host : undefined,
    }
  })
}
