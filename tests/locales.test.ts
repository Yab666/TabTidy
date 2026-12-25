import { expect, test } from 'vitest'
import en from '../public/_locales/en/messages.json'
import zh from '../public/_locales/zh_CN/messages.json'
import { themes } from '../src/data/preferences'
import { dictionary, translator } from '../src/ui/i18n'

test('all theme names, UI keys, substitution tokens and extension messages are available in Chinese and English', () => {
  expect(Object.keys(zh).sort()).toEqual(Object.keys(en).sort())
  expect(Object.keys(dictionary['zh-CN'])).toEqual(Object.keys(dictionary.en))
  for (const theme of themes) expect(dictionary['zh-CN'][theme]).toBeTruthy()
  for (const [key, value] of Object.entries(dictionary['zh-CN'])) {
    const english = dictionary.en[key as keyof typeof dictionary.en]
    expect(value.trim() && english.trim()).toBeTruthy()
    expect(value.match(/\{\d+\}/g)?.sort()).toEqual(english.match(/\{\d+\}/g)?.sort())
    expect(english).not.toMatch(/[\p{Script=Han}]/u)
  }
})

test('English counts use the appropriate noun for the actual value of each placeholder', () => {
  const t = translator('en')
  expect(t('total', 1)).toBe('1 bookmark')
  expect(t('tabsDone', 1, 2, 1)).toBe('Saved 1 of 2 pages with 1 offline copy')
  expect(t('excerpts', 1)).toBe('1 highlight')
  expect(t('cached', 1)).toBe('Saved 1 page copy on this device')
  expect(t('imported', 1001)).toBe('Imported 1,001 bookmarks')
  expect(translator('zh-CN')('total', 1)).toBe('1 条收藏')
})
