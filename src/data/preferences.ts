import { defaults, type ModelConfig } from '../ai/client'
import { checkRelease, defaultRepo, type Release } from '../core/releases'
import { announce } from './bookmarks'
import type { Database } from './database'

export const themes = ['light', 'graphite', 'navy', 'warm'] as const
export type Theme = (typeof themes)[number]
export type Locale = 'zh-CN' | 'en'
export interface Preferences {
  theme: Theme
  locale: Locale
  wallpaper: boolean
  layout: 'cards' | 'list'
  repo: string
  dismissed?: string
  model: ModelConfig
  autoEnrich: boolean
  recall: boolean
  mutedSites: string[]
  recallUntil: number
  excerptFolder?: string
}
export const initial: Preferences = {
  theme: 'light',
  locale: 'zh-CN',
  wallpaper: true,
  layout: 'cards',
  repo: defaultRepo,
  model: defaults.openai,
  autoEnrich: false,
  recall: true,
  mutedSites: [],
  recallUntil: 0,
}

export async function preferences(db: Database): Promise<Preferences> {
  return { ...initial, ...(await db.get<Preferences>('settings', 'preferences')) }
}

export async function updatePreferences(
  db: Database,
  patch: Partial<Preferences> | ((value: Preferences) => Partial<Preferences>)
) {
  const next = await db.change<Preferences>('settings', 'preferences', (old) => {
    const value = { ...initial, ...old }
    return { ...value, ...(typeof patch === 'function' ? patch(value) : patch) }
  })
  announce('settings')
  return next!
}

export function readRelease(db: Database, repo: string) {
  return db.get<Release>('settings', 'release-' + repo)
}

export async function refreshRelease(db: Database, manual = false, send = fetch) {
  const { repo } = await preferences(db)
  const prior = await readRelease(db, repo)
  if (!manual && prior && Date.now() - prior.checked < 23.9 * 3600000) return prior
  const release = await checkRelease(repo, send)
  await db.change('settings', 'release-' + repo, () => release)
  announce('release')
  return release
}
