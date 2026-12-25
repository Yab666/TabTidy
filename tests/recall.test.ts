// @vitest-environment jsdom
import { test, expect, vi } from 'vitest'
import { clipBytes, pageQuery } from '../src/content/context'
import { eligible, suggest, suppressed } from '../src/core/recall'
import { indexTree } from '../src/core/tree'
import type { Match } from '../src/engine/engine.mjs'

test('only supported engines and article headings provide a bounded query', () => {
  document.body.innerHTML = '<h1>Navigation</h1>'
  for (const url of [
    'www.google.com/search?q=',
    'global.bing.com/search?q=',
    'edge-1.bing.com/search?q=',
    'cn.bing.com/search?q=',
    'www.baidu.com/s?wd=',
    'duckduckgo.com/?q=',
    'github.com/search?q=',
  ]) {
    expect(pageQuery(new URL('https://' + url + 'Rust+WASM'), document)).toBe('Rust WASM')
  }
  expect(pageQuery(new URL('https://bing.com.evil.test/search?q=secret'), document)).toBe('')
  document.body.innerHTML = '<article><h1>真实文章</h1><p>secret</p></article>'
  document.title = '阅读笔记'
  expect(pageQuery(new URL('https://example.com/doc'), document)).toBe('真实文章 阅读笔记')
  const clipped = clipBytes('🧪中文'.repeat(500))
  expect(
    new TextEncoder().encode(JSON.stringify({ type: 'recall', action: 'match', query: clipped })).length
  ).toBeLessThan(500)
  expect(clipped).not.toContain('�')
  const malformed = clipBytes('\uD800'.repeat(1000))
  expect(
    new TextEncoder().encode(JSON.stringify({ type: 'recall', action: 'match', query: malformed })).length
  ).toBeLessThan(500)
})

test('switch, cooldown, site mute and short/generic searches suppress prompts', () => {
  const prefs = { recall: true, recallUntil: 51, mutedSites: ['a.test'] }
  expect(suppressed('b.test', prefs, 50)).toBe(true)
  expect(suppressed('b.test', prefs, 51)).toBe(false)
  expect(suppressed('a.test', prefs, 52)).toBe(true)
  expect(suppressed('b.test', { ...prefs, recall: false }, 52)).toBe(true)
  for (const q of ['a', '登录', 'index', 'Search', 'test@example.org', '文'.repeat(200)])
    expect(eligible(q)).toBe(false)
})

test('no current URL, duplicate or low-evidence results, and an exact quote opens its text anchor', () => {
  const { items } = indexTree([
    {
      id: '0',
      title: '',
      children: [
        {
          id: '1',
          title: 'Docs',
          children: [
            { id: '2', title: 'Rust WASM', url: 'https://docs.test/current#x' },
            { id: '3', title: 'Rust WASM', url: 'https://docs.test/one' },
            { id: '4', title: 'Rust WASM', url: 'https://docs.test/one?utm_source=mail' },
            { id: '5', title: 'Rust news', url: 'https://docs.test/news' },
          ],
        },
      ],
    },
  ])
  items[1].info.excerpts.push({ text: 'Rust WASM quickstart', created: 7 })
  const hits: Match[] = items.map((_, row) => ({
    row,
    source: 'title',
    score: 1,
    cosine: 0.8,
    bm25: 10,
    offset: 0,
    length: 4,
  }))
  const results = suggest(items, hits, 'Rust WASM', 'https://docs.test/current?utm_source=news')
  expect(results.map((b) => b.id)).toEqual(['3'])
  expect(results[0].anchor).toContain('#:~:text=Rust%20WASM')
})

test('a new SPA search replaces the tab ticket without authorizing another URL or document', async () => {
  const store: Record<string, unknown> = {}
  const remove = vi.fn()
  vi.stubGlobal('chrome', {
    tabs: { onRemoved: { addListener: (fn: () => void) => remove.mockImplementation(fn) } },
    storage: {
      session: {
        get: async () => store,
        set: async (entries: object) => Object.assign(store, entries),
        remove: (key: string) => delete store[key],
      },
    },
  })
  vi.doMock('../src/data/preferences', () => ({
    preferences: async () => ({ recall: true, recallUntil: 0, mutedSites: [] }),
    updatePreferences: async () => {},
  }))
  vi.doMock('../src/platform/offscreen', () => ({
    backgroundEngine: async ({ query }: { query: string }) => [{ id: query, title: query }],
  }))
  try {
    const { handleRecall } = await import('../src/background/recall')
    const sender = (query: string) => ({
      documentId: 'doc',
      tab: { id: 7, url: 'https://global.bing.com/search?q=' + query } as chrome.tabs.Tab,
      url: 'https://global.bing.com/search?q=first',
    })
    const match = (query: string) => handleRecall({ action: 'match', query }, sender(query))
    expect(await match('first')).toMatchObject({ matches: [{ id: 'first' }] })
    expect(await match('first')).toBeNull()
    expect(await match('second')).toMatchObject({ matches: [{ id: 'second' }] })
    expect(await match('second')).toBeNull()
    expect(
      await handleRecall({ action: 'close' }, { ...sender('second'), url: 'https://other.test/' })
    ).toBeNull()
    expect(await handleRecall({ action: 'close' }, sender('first'))).toBeNull()
    expect(await handleRecall({ action: 'close' }, { ...sender('second'), documentId: 'other' })).toBeNull()
    expect(await handleRecall({ action: 'close' }, sender('second'))).toBe(true)
    remove(7)
    expect(store).toEqual({})
  } finally {
    vi.unstubAllGlobals()
    vi.doUnmock('../src/data/preferences')
    vi.doUnmock('../src/platform/offscreen')
  }
})
