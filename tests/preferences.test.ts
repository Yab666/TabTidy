import 'fake-indexeddb/auto'
import { expect, test } from 'vitest'
import { Database } from '../src/data/database'
import { preferences, refreshRelease, themes, updatePreferences } from '../src/data/preferences'

test('four themes and separate locale changes persist without a lost write and releases are cached per fork', async () => {
  const db = new Database(crypto.randomUUID())
  expect(themes).toEqual(['light', 'graphite', 'navy', 'warm'])
  expect(await preferences(db)).toMatchObject({
    theme: 'light',
    wallpaper: true,
    repo: 'Yab666/TabTidy',
    autoEnrich: false,
  })
  await Promise.all([updatePreferences(db, { theme: 'navy' }), updatePreferences(db, { locale: 'en' })])
  expect(await preferences(db)).toMatchObject({ theme: 'navy', locale: 'en' })
  const send = async () => new Response(null, { status: 404 })
  expect((await refreshRelease(db, true, send)).status).toBe('none')
  expect(
    (
      await refreshRelease(db, false, async () => {
        throw new Error('Unexpected network')
      })
    ).status
  ).toBe('none')
  await updatePreferences(db, { repo: 'owner/fork' })
  expect((await refreshRelease(db, false, send)).repo).toBe('owner/fork')
})
