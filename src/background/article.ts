import { parse, type DefaultTreeAdapterMap } from 'parse5'
import { publicPage } from '../core/health'
import type { PageText } from '../core/tree'

type Node = DefaultTreeAdapterMap['node']
const hidden = new Set([
  'style',
  'script',
  'noscript',
  'template',
  'nav',
  'aside',
  'footer',
  'svg',
  'form',
  'iframe',
  'canvas',
])

function extract(html: string, limit: number): PageText {
  const pending: Node[] = [parse(html)]
  const regions = new Map<string, Node>()
  let description = ''
  while (pending.length) {
    const node = pending.pop()!
    if (hidden.has(node.nodeName)) continue
    if ('tagName' in node) {
      if (!regions.has(node.tagName)) regions.set(node.tagName, node)
      if (node.tagName === 'meta') {
        const attrs = Object.fromEntries(node.attrs.map((a) => [a.name, a.value]))
        if (
          attrs.name?.toLowerCase() === 'description' ||
          (!description && attrs.property === 'og:description')
        ) {
          description = attrs.content?.trim().slice(0, 500) ?? ''
        }
      }
    }
    if ('childNodes' in node)
      for (let i = node.childNodes.length - 1; i >= 0; i--) pending.push(node.childNodes[i])
  }
  function text(root: Node | undefined, limit: number) {
    if (!root) return ''
    const stack = [root]
    let value = ''
    while (stack.length && value.length < limit) {
      const node = stack.pop()!
      if (hidden.has(node.nodeName)) continue
      if ('value' in node) value += node.value.replace(/\s+/g, ' ').trim() + ' '
      if ('childNodes' in node)
        for (let i = node.childNodes.length - 1; i >= 0; i--) stack.push(node.childNodes[i])
    }
    return value.replace(/\s+/g, ' ').trim().slice(0, limit)
  }
  return {
    title: text(regions.get('title'), 300),
    description,
    source: 'public',
    capturedAt: Date.now(),
    text: text(regions.get('article') ?? regions.get('main') ?? regions.get('body'), limit),
  }
}

export async function fetchPage(url: string, send = fetch) {
  if (!publicPage(url)) throw new Error('skipped')
  const response = await send(url, {
    credentials: 'omit',
    redirect: 'error',
    referrerPolicy: 'no-referrer',
    cache: 'no-store',
    signal: AbortSignal.timeout(12000),
    headers: { Accept: 'text/html, application/xhtml+xml' },
  })
  return readPage(response)
}

export async function readPage(response: Response, limit = 1500) {
  const type = response.headers.get('Content-Type') ?? ''
  if (!response.ok || !response.body || !/^(text\/html|application\/xhtml\+xml)\b/i.test(type)) {
    await response.body?.cancel()
    throw new Error('notHtml')
  }
  const charset = /charset=["']?([^"'\s;]+)/i.exec(type)?.[1]
  let decoder: TextDecoder
  try {
    decoder = new TextDecoder(charset ?? 'utf-8')
  } catch {
    decoder = new TextDecoder()
  }
  const reader = response.body.getReader()
  let html = '',
    remaining = 1024 * 1024
  try {
    while (remaining > 0) {
      const { done, value } = await reader.read()
      if (done) break
      html += decoder.decode(value.subarray(0, remaining), { stream: true })
      remaining -= value.length
    }
    return extract(html + decoder.decode(), limit)
  } finally {
    await reader.cancel()
  }
}
