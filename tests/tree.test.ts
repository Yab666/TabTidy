import 'fake-indexeddb/auto'
import { expect, test } from 'vitest'
import { indexTree, scope, type Tree } from '../src/core/tree'
import { Database } from '../src/data/database'
import { editInfo, readLibrary } from '../src/data/library'

const roots: Tree = [
  {
    id: '0',
    title: '',
    children: [
      {
        id: '7',
        title: '收藏夹栏',
        folderType: 'bookmarks-bar',
        children: [
          { id: '11', title: '文档', children: [{ id: '12', title: '首页', url: 'https://dev.example/' }] },
          { id: '13', title: '文档', children: [] },
          { id: '14', title: '档案', url: 'file:///C:/report.pdf' },
        ],
      },
      {
        id: '20',
        title: '公司',
        unmodifiable: 'managed',
        children: [{ id: '21', title: 'Policies', url: 'https://work.example/' }],
      },
    ],
  },
]

test('a new profile view includes nested, empty, same-name and managed folders with accurate counts', () => {
  const lib = indexTree(roots)
  expect(lib.folders.map((f) => [f.id, f.count])).toEqual([
    ['7', 2],
    ['11', 1],
    ['13', 0],
    ['20', 1],
  ])
  expect(lib.defaultFolder).toBe('7')
  expect(scope(lib, '7').map((b) => b.id)).toEqual(['12', '14'])
  expect(scope(lib, '7', true).map((b) => b.id)).toEqual(['14'])
  expect(lib.items[0].path).toEqual(['收藏夹栏', '文档'])
  expect(lib.items[2].readOnly).toBe(true)
  expect(lib.folders[0].system).toBe(true)
})

test('tags and concurrent visit updates follow only their own bookmark ID and normalized URL', async () => {
  const db = new Database(crypto.randomUUID())
  const item = indexTree(roots).items[0]
  await editInfo(db, item, { tags: ['开发'], pinned: true })
  await Promise.all([1, 2].map(() => editInfo(db, item, (info) => ({ visits: info.visits + 1 }))))
  const next = structuredClone(roots)
  const folder = next[0].children![0].children![0]
  folder.children!.push({ ...folder.children![0], id: '55' })
  folder.children![0].url += '?utm_source=foo'
  const lib = await readLibrary(db, { read: async () => next })
  expect(lib.items[0].info).toMatchObject({ tags: ['开发'], visits: 2, pinned: true })
  expect(lib.items[1].info.tags).toEqual([])
  folder.children![0].url = 'https://something-else.example/'
  expect((await readLibrary(db, { read: async () => next })).items[0].info.tags).toEqual([])
})
