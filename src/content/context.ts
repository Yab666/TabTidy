export function clipBytes(value: string, max = 448) {
  const enc = new TextEncoder()
  const buffer = new Uint8Array(max)
  const clean = value.slice(0, max).replace(/[\x00-\x1f"\\]/g, ' ')
  const { written } = enc.encodeInto(clean, buffer)
  return new TextDecoder().decode(buffer.subarray(0, written)).trim()
}

// Only known results paths qualify. Other pages need an article heading.
export function searchQueryFromUrl(url: URL) {
  const host = url.hostname.replace(/^(www|m)\./, '')
  const path = url.pathname
  const search =
    (/^google\.(?:com|com\.[a-z]{2}|co\.[a-z]{2}|[a-z]{2})$/.test(host) && path === '/search') ||
    (/^([a-z0-9-]+\.)?bing\.com$/.test(url.hostname) && path === '/search') ||
    (host === 'github.com' && path === '/search') ||
    (host === 'duckduckgo.com' && /^\/(html\/?)?$/.test(path))
  if (search) return clipBytes(url.searchParams.get('q') || '')
  if (host === 'baidu.com' && path === '/s')
    return clipBytes(url.searchParams.get('wd') || url.searchParams.get('word') || '')
}

export function pageQuery(url: URL, doc: Document) {
  const query = searchQueryFromUrl(url)
  if (query !== undefined) return query
  const heading = doc.getElementsByTagName('h1')[0]
  if (!heading || !heading.closest('article,main,[role=main]') || heading.isContentEditable) return ''
  const first = heading.textContent?.slice(0, 250).trim() || ''
  const title = doc.title.slice(0, 250).trim()
  return clipBytes(title.includes(first) ? title : first.includes(title) ? first : first + ' ' + title)
}
