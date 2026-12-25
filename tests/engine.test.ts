import { readFile } from 'node:fs/promises'
import { beforeAll, expect, test } from 'vitest'
import { indexTree } from '../src/core/tree'
import { createEngine, resolveHit, type Engine } from '../src/engine/engine.mjs'

let engine: Engine
beforeAll(async () => {
  const bytes = await readFile('public/wasm/tabtidy_engine.wasm')
  expect(bytes.length).toBeLessThanOrEqual(200 * 1024)
  engine = await createEngine(bytes)
})

const { items } = indexTree([
  {
    id: '0',
    title: '',
    children: [
      {
        id: '1',
        title: '设计',
        children: [
          { id: '2', title: '首页', url: 'https://remove.bg/' },
          { id: '3', title: 'React Documentation', url: 'https://react.dev/' },
          { id: '4', title: 'Untitled', url: 'https://x.test/guide' },
        ],
      },
    ],
  },
])
items[0].info.keywords = ['抠图', '去背景', '透明底']
items[0].info.tags = ['部署']
items[0].info.excerpts = [
  { text: '前言 📖', created: 1 },
  { text: '先设置环境变量 REACT_DEFAULT，再重启', created: 2 },
]
items[2].info.page = {
  title: '示例',
  description: '',
  source: 'dom',
  capturedAt: 0,
  text: '🧪'.repeat(7800) + '最后还有下载选项。下载免费的矢量图标，也可以在线切图。',
}

test('real WASM hybrid search handles CJK, prefixes, fuzzy titles, scopes and UTF-16 offsets', () => {
  engine.rebuild(items)
  for (const [q, row, source] of [
    ['环境变量', 0, 'excerpt'],
    ['我之前收藏的免费切图或矢量图标网站在哪？', 2, 'body'],
    ['部署', 0, 'tags'],
    ['rctdoc', 1, 'title'],
    ['Docum', 1, 'title'],
    ['免费抠图', 0, 'keywords'],
    ['下载选项', 2, 'body'],
    ['guide', 2, 'url'],
  ] as const) {
    const hit = engine.search(q)[0]
    expect(hit, q).toMatchObject({ row, source })
    expect(hit.score).toBeGreaterThan(0)
  }
  const last = engine.search('下载选项')[0]
  expect(last.offset).toBeGreaterThanOrEqual(15600)
  expect(resolveHit(items[2], last).snippet).toContain('下载选项')
  const quote = engine.search('环境变量')[0]
  expect(resolveHit(items[0], quote).excerpt?.created).toBe(2)
  expect(engine.search('设计')).toHaveLength(3)
  expect(engine.search('设')).toHaveLength(3)
  expect(engine.search('设计图').some((hit) => hit.source === 'path')).toBe(true)
  expect(engine.search('摄像设计师').some((hit) => hit.source === 'title')).toBe(false)
  expect(engine.search('设计', { mask: new Uint8Array([0, 1, 0]) }).map((h) => h.row)).toEqual([1])
  expect(engine.search('unfindable')).toEqual([])
  expect(engine.search('部署', { limit: 0 })).toEqual([])
  expect(engine.search('部署', { mode: 'bm25' })[0].cosine).toBe(0)
  expect(engine.search('部署', { mode: 'vector' })[0].bm25).toBe(0)
})

test('real embeddings are quantized, rank vector-only hits and never mix with hash projections', () => {
  engine.reset()
  const query = Float32Array.from({ length: 384 }, (_, i) => Math.sin(i))
  engine.add(
    items[0],
    query.map((x) => -x)
  )
  engine.add(
    items[1],
    query.map((x) => 2 * x)
  )
  engine.add(items[2])
  const hits = engine.search('unrelated', { embedding: query })
  expect(hits).toHaveLength(1)
  expect(hits[0].row).toBe(1)
  expect(hits[0].cosine).toBeGreaterThan(0.999)
  const dense = engine.search('', { mode: 'vector', embedding: query })
  expect(dense.map((hit) => hit.row)).toEqual([1, 0])
  expect(dense[1].cosine).toBeLessThan(-0.999)
  expect(() => engine.add(items[0], [1, 2])).toThrow()
  expect(() => engine.search('test', { embedding: Array(384).fill(NaN) })).toThrow()
  expect(() => engine.add(items[1], new Float32Array(384))).toThrow()
  expect(engine.size).toBe(3)
})

test('WASM SimHash is a stable unsigned 64-bit value and clusters identical documents', () => {
  const fp = engine.simhash('Rust', '索引')
  expect(fp).toMatch(/^[0-9a-f]{16}$/)
  expect(engine.hamming(fp, engine.simhash('RUST', '索引'))).toBe(0)
  expect(engine.hamming('ffffffffffffffff', '0000000000000000')).toBe(64)
  engine.rebuild([items[0], items[1], items[0]])
  expect(engine.clusters()).toEqual([[0, 2]])
})

test('drift discriminates parking, gambling and soft 404 from legitimate or gated pages', () => {
  const old = 'Rust 开发指南'
  const hash = engine.simhash(old, '异步程序的生命周期和内存管理。')
  for (const [title, body, reason] of [
    ['This domain is for sale', 'Buy this domain', 'sale'],
    ['域名停放', '该域名已过期，请联系注册商', 'parking'],
    ['澳门赌场', '体育博彩', 'gambling'],
    ['Page not found', '404', 'gone'],
    [old, 'An article about domain parking', null],
    ['Sign in', 'Enter your password', null],
    ['暂时无法访问', '维护中', null],
  ]) {
    const current = engine.simhash(title!, body!)
    const result = engine.driftScore(hash, current, old, title!, body!)
    expect(result.reason, title!).toBe(reason)
    expect(result.suspicious).toBe(!!reason)
  }
})
