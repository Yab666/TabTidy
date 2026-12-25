import type { Bookmark } from './tree'
import { canOpen, normalized, pageIdentity, textFragment } from './urls'
import type { Match } from '../engine/engine.mjs'
import { resolveHit } from '../engine/engine.mjs'

export interface Suggestion {
  id: string
  title: string
  url: string
  anchor: string
  snippet: string
  offline: boolean
}

export function eligible(query: string) {
  const text = query.trim().toLowerCase()
  if (new TextEncoder().encode(text).length >= 500 || /https?:\/\/|@/.test(text)) return false
  if (
    /^(首页|主页|文档|设置|搜索|欢迎|登录|home|index|search|sign in|login|settings|untitled|welcome|documentation)$/i.test(
      text
    )
  )
    return false
  return (text.match(/\p{Script=Han}/gu)?.length ?? 0) >= 3 || /[a-z]{5,}|[a-z]{2,}\s+[a-z]{2,}/i.test(text)
}

export function suppressed(
  host: string,
  prefs: { recall: boolean; mutedSites: string[]; recallUntil: number },
  now = Date.now()
) {
  return !prefs.recall || prefs.recallUntil > now || prefs.mutedSites.includes(host)
}

export function suggest(items: Bookmark[], matches: Match[], query: string, url: string): Suggestion[] {
  if (!eligible(query)) return []
  const seen = new Set([normalized(pageIdentity(url))])
  const hashes = new Set<string>()
  const results: Suggestion[] = []
  const text = query.toLowerCase().trim()
  const words = [...new Set(text.match(/[\p{Script=Han}]{2,}|[a-z\d+#]{3,}/gu) ?? [])]
  for (const match of matches) {
    const item = items[match.row]
    if (!item || !/^https?:\/\//i.test(item.url) || !canOpen(item.url) || match.bm25 <= 0.01) continue
    const key = normalized(pageIdentity(item.url))
    const hash = item.info.page?.simhash
    if (seen.has(key) || (hash && hashes.has(hash))) continue
    const { info } = item
    const hit = resolveHit(item, match)
    const metadata = [item.title, info.page?.title, ...info.tags, ...info.keywords].join('\n').toLowerCase()
    const snippet = hit.snippet ?? ''
    const evidence = metadata + '\n' + snippet.toLowerCase()
    // Projection similarity is only a ranking input. Require independent
    // lexical evidence before interrupting the reader.
    const exact =
      metadata.includes(text) ||
      (text.length >= 6 && !['path', 'url'].includes(match.source) && snippet.toLowerCase().includes(text))
    const coverage = words.filter((w) => evidence.includes(w)).length
    if (!exact && !(words.length >= 2 && coverage / words.length >= 0.8 && match.cosine >= 0.28)) continue
    const excerpt = hit.excerpt?.text ?? info.excerpts.find((q) => q.text.toLowerCase().includes(text))?.text
    const passage =
      excerpt ?? (match.source === 'body' ? snippet.replace(/^…|…$/g, '') : info.excerpts[0]?.text)
    const anchor = excerpt || (info.page?.text.toLowerCase().includes(text) ? query.trim() : passage)
    const lines = (info.page?.text || '').split('\n', 3)
    if (lines.length > 1 && item.title.includes(lines[0])) lines.shift()
    results.push({
      id: item.id,
      title: item.title || new URL(item.url).hostname,
      url: item.url,
      anchor: anchor ? textFragment(item.url, anchor) : item.url,
      snippet: (passage || info.summary || lines.join(' ') || new URL(item.url).hostname).slice(0, 160),
      offline: !!info.page?.text,
    })
    seen.add(key)
    if (hash) hashes.add(hash)
    if (results.length === 3) break
  }
  return results
}
