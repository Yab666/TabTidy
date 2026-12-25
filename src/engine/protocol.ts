import type { Bookmark, PageText } from '../core/tree'
import type { Drift, Match, Options } from './engine.mjs'

export type Command =
  | { type: 'index'; items: Bookmark[] }
  | { type: 'search'; query: string; options: Options }
  | { type: 'fingerprint'; title: string; text: string }
  | { type: 'compare'; original?: PageText; title: string; current: PageText }

export interface Reply {
  index: number
  search: Match[]
  fingerprint: string
  compare: Drift
}
export interface Request {
  id: number
  url: string
  command: Command
}
