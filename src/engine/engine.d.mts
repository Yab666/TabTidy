import type { Bookmark } from '../core/tree'
import type { Hit, MatchSource } from '../core/search'

export interface Match {
  row: number
  source: MatchSource
  offset: number
  length: number
  bm25: number
  cosine: number
  score: number
}
export interface Drift {
  distance: number
  overlap: number
  reason: 'sale' | 'parking' | 'gambling' | 'gone' | 'unrelated' | null
  suspicious: boolean
}
export interface Options {
  limit?: number
  mode?: 'bm25' | 'vector' | 'hybrid'
  embedding?: Float32Array | number[]
  mask?: Uint8Array
}
export interface Engine {
  readonly size: number
  readonly memoryBytes: number
  reset(): void
  add(bookmark: Bookmark, embedding?: Options['embedding']): void
  rebuild(bookmarks: Bookmark[]): void
  search(query: string, options?: Options): Match[]
  simhash(title: string, text: string): string
  hamming(a: string, b: string): number
  driftScore(
    saved: string,
    current: string,
    savedTitle: string,
    currentTitle: string,
    currentText: string
  ): Drift
  clusters(radius?: number): number[][]
}
export function createEngine(bytes: BufferSource): Promise<Engine>
export function resolveHit(bookmark: Bookmark, match: Match): Hit
