import { useCallback, useEffect, useMemo, useState } from 'react'
import { createIndex, type Hit } from '../core/search'
import type { Bookmark } from '../core/tree'
import { WorkerClient } from '../engine/client'
import { resolveHit } from '../engine/engine.mjs'

export function useFinder(items: Bookmark[], report: (error: unknown) => void) {
  const client = useMemo(() => new WorkerClient(), [])
  useEffect(() => () => client.close(), [client])
  const find = useMemo(() => {
    let fallback: ReturnType<typeof createIndex> | undefined
    return async (query: string, limit: number, allowed?: Set<string>): Promise<Hit[]> => {
      if (!query.trim()) {
        const rows = allowed ? items.filter((b) => allowed.has(b.id)) : items
        return rows.slice(0, limit).map((bookmark) => ({ bookmark, score: 0 }))
      }
      try {
        const mask = allowed ? Uint8Array.from(items, (b) => Number(allowed.has(b.id))) : undefined
        const matches = await client.search(items, query, { limit, mask })
        return matches.map((match) => resolveHit(items[match.row], match))
      } catch {
        if (!fallback) {
          report(new Error('engineFailed'))
          fallback = createIndex(items)
        }
        return fallback(query)
          .filter((hit) => !allowed || allowed.has(hit.bookmark.id))
          .slice(0, limit)
      }
    }
  }, [client, items, report])
  useEffect(() => {
    if (items.length) void client.prepare(items)
    else client.invalidate()
  }, [client, items])
  const compare = useCallback(
    (item: Bookmark, current: NonNullable<Bookmark['info']['page']>) => client.compare(item, current),
    [client]
  )
  return { find, compare }
}

export function useHits(
  find: ReturnType<typeof useFinder>['find'],
  query: string,
  limit: number,
  allowed?: Set<string>
) {
  const key = useMemo(() => ({ query, limit, allowed, find }), [query, limit, allowed, find])
  const [result, set] = useState<{ key: typeof key; hits: Hit[] }>()
  useEffect(() => {
    let current = true
    void find(query, limit, allowed).then((hits) => {
      if (current) set({ key, hits })
    })
    return () => {
      current = false
    }
  }, [key])
  return { pending: result?.key !== key, hits: result?.key === key ? result.hits : [] }
}
