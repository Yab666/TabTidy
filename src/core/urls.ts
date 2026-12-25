const tracking = /^(?:utm_.*|spm|fbclid|gclid|dclid|msclkid|mc_cid|mc_eid|igshid|yclid|gbraid|wbraid)$/i

export function cleanUrl(raw: string) {
  if (!/^https?:\/\//i.test(raw)) return raw
  const hash = raw.indexOf('#')
  const head = hash < 0 ? raw : raw.slice(0, hash)
  const q = head.indexOf('?')
  if (q < 0) return raw
  const fields = head.slice(q + 1).split('&')
  const keep = fields.filter((field) => {
    try {
      return !tracking.test(decodeURIComponent(field.split('=', 1)[0]))
    } catch {
      return true
    }
  })
  if (fields.length === keep.length) return raw
  return head.slice(0, q) + (keep.length ? '?' + keep.join('&') : '') + raw.slice(head.length)
}

export function normalized(raw: string) {
  try {
    const url = new URL(cleanUrl(raw))
    if (!['https:', 'http:'].includes(url.protocol)) return url.href
    url.searchParams.sort()
    return (url.origin + url.pathname.replace(/\/+$/, '') + url.search + url.hash).toLowerCase()
  } catch {
    return raw.trim()
  }
}

export function duplicates<T extends { url: string }>(items: T[]) {
  const groups = new Map<string, T[]>()
  for (const item of items) {
    const key = normalized(item.url)
    const group = groups.get(key)
    if (group) group.push(item)
    else groups.set(key, [item])
  }
  return [...groups.values()].filter((group) => group.length > 1)
}

export function canOpen(raw: string) {
  try {
    const { protocol, username, password } = new URL(raw)
    return (
      !username &&
      !password &&
      (['http:', 'https:', 'file:', 'edge:', 'chrome:', 'ftp:'].includes(protocol) || raw === 'about:blank')
    )
  } catch {
    return false
  }
}

export function withoutTextFragment(raw: string) {
  const url = new URL(raw)
  url.hash = url.hash.slice(1).split(':~:')[0]
  return url.href
}

export function pageIdentity(raw: string) {
  const url = new URL(withoutTextFragment(cleanUrl(raw)))
  // Ordinary headings identify a passage, but hash-routed apps can change documents.
  if (!/^#[/!?]/.test(url.hash)) url.hash = ''
  return url.href
}

export { textFragment } from './text-fragment.mjs'
