import type { Bookmark, Excerpt } from './tree'

export type MatchSource =
  | 'title'
  | 'url'
  | 'path'
  | 'tags'
  | 'keywords'
  | 'summary'
  | 'note'
  | 'excerpt'
  | 'body'
export interface Hit {
  bookmark: Bookmark
  score: number
  source?: MatchSource
  snippet?: string
  excerpt?: Excerpt
  offset?: number
  length?: number
}

export function keywords(query: string) {
  const words =
    query
      .trim()
      .toLowerCase()
      .match(/[\p{Script=Han}]+|[\p{L}\d_+-]+/gu) ?? []
  return [
    ...new Set(
      words.flatMap((word) => {
        if (!/\p{Script=Han}/u.test(word) || word.length < 3) return [word]
        return Array.from({ length: word.length - 1 }, (_, i) => word.slice(i, i + 2))
      })
    ),
  ].slice(0, 40)
}

function fuzzy(text: string, term: string) {
  if (term.length < 3 || term.length > 30 || /\s/.test(term)) return false
  let position = 0
  for (const c of term) {
    const index = text.indexOf(c, position)
    if (index < 0 || (position && index - position > 3)) return false
    position = index + 1
  }
  return true
}

export function fragment(text: string, query: string, limit = 180, lower = text.toLowerCase()) {
  if (text.length <= limit) return text
  const exact = lower.indexOf(query.toLowerCase())
  const match =
    exact < 0
      ? (keywords(query)
          .map((t) => lower.indexOf(t))
          .find((i) => i >= 0) ?? 0)
      : exact
  const start = Math.max(0, match - 40)
  return (start ? '…' : '') + text.slice(start, start + limit) + (start + limit < text.length ? '…' : '')
}

interface Field {
  name: MatchSource
  text: string
  lower: string
  weight: number
  excerpt?: Excerpt
}

function fields(b: Bookmark) {
  const result: Field[] = []
  const add = (name: MatchSource, text: string, weight: number, excerpt?: Excerpt) => {
    if (text) result.push({ name, text, lower: text.toLowerCase(), weight, excerpt })
  }
  const { info } = b
  add('title', b.title, 9)
  add('tags', info.tags.join(' · '), 7)
  add('keywords', info.keywords.join(' · '), 8)
  add('url', b.url, 4)
  add('path', b.path.join(' / '), 3)
  add('summary', info.summary, 5)
  add('note', info.note, 4)
  for (const quote of info.excerpts) add('excerpt', quote.text, 10, quote)
  if (info.page) {
    add('summary', [info.page.title, info.page.description].join(' '), 5)
    add('body', info.page.text, 5)
  }
  return result
}

// Created only when the library changes. No I/O or model calls in a keystroke.
export function createIndex(items: Bookmark[]) {
  const index = items.map((bookmark) => ({ bookmark, fields: fields(bookmark) }))
  return (query: string, limit = Infinity): Hit[] => {
    const term = query.toLowerCase().trim()
    if (!term) return items.slice(0, limit).map((bookmark) => ({ bookmark, score: 0 }))
    const parts = keywords(term).filter((word) => term !== word)
    const hits: Hit[] = []
    for (const row of index) {
      let score = 0,
        highest = 0,
        source: Field | undefined
      for (const field of row.fields) {
        let rank = field.lower === term ? 20 : field.lower.includes(term) ? 14 : 0
        if (!rank) for (const part of parts) if (field.lower.includes(part)) rank++
        rank *= field.weight
        if (!rank && field.name === 'title' && fuzzy(field.lower, term)) rank = 1
        score += rank
        if (rank > highest) {
          highest = rank
          source = field
        }
      }
      if (source) {
        const matched = source
        hits.push({
          bookmark: row.bookmark,
          score,
          source: matched.name,
          excerpt: matched.excerpt,
          get snippet() {
            return fragment(matched.text, term, 180, matched.lower)
          },
        })
      }
    }
    return hits.sort((a, b) => b.score - a.score).slice(0, limit)
  }
}

export function search(items: Bookmark[], query: string) {
  return createIndex(items)(query)
}
