import 'fake-indexeddb/auto'
import { expect, test } from 'vitest'
import { backupNodes, exportJson, importJson } from '../src/backup/format'
import { exportHtml, importHtml } from '../src/backup/html'
import { exportMarkdown, importMarkdown } from '../src/backup/markdown'
import { importInto } from '../src/backup/restore'
import { indexTree } from '../src/core/tree'
import { previewStore } from '../src/data/bookmarks'
import { Database } from '../src/data/database'
import { readLibrary } from '../src/data/library'

const lib = indexTree([
  {
    id: '0',
    title: '',
    children: [
      {
        id: '1',
        title: 'Docs & <title>',
        children: [
          { id: '2', title: 'A [doc] (2) & "reference"', url: 'https://docs.example/read?a=3&b=(4)' },
          { id: '3', title: 'PDFs', children: [{ id: '4', title: 'Local', url: 'file:///D:/doc.pdf' }] },
        ],
      },
    ],
  },
])
lib.items[0].info.tags = ['书签', '开发']
lib.items[0].info.excerpts = [{ text: 'saved quote', created: 10 }]
lib.items[0].info.page = {
  title: 'PRIVATE',
  description: 'hidden',
  text: 'PRIVATE',
  capturedAt: 10,
  source: 'dom',
}

test('portable JSON preserves bookmarks, tags, local files and quotes without cached private pages or credentials', () => {
  const json = exportJson(lib)
  expect(json).not.toContain('PRIVATE')
  const restored = importJson(json)
  expect(restored).toEqual(backupNodes(lib))
  expect(restored[0].children![0].info?.excerpts[0].text).toBe('saved quote')
  expect(restored[0].children![1].children![0].url).toBe('file:///D:/doc.pdf')
  expect(() => importJson(json.replace('https://docs.example', 'javascript:alert'))).toThrow('badBackup')
  expect(
    importJson(
      JSON.stringify({
        schemaVersion: 3,
        spaces: [{ name: 'Work', items: [{ title: 'Doc', url: 'https://a.example/' }] }],
        links: [],
      })
    )[0].title
  ).toBe('Work')
})

test('Netscape bookmark HTML round trips folder nesting, names and URLs, while ignoring executable links', () => {
  const html = exportHtml(backupNodes(lib))
  expect(html).toContain('NETSCAPE-Bookmark-file-1')
  const restored = importHtml(html)
  expect(restored[0].title).toBe(lib.folders[0].title)
  expect(restored[0].children![0]).toMatchObject({ title: lib.items[0].title, url: lib.items[0].url })
  expect(restored[0].children![1].children![0].url).toBe('file:///D:/doc.pdf')
  expect(
    importHtml('<DL><p><DT><A HREF="javascript:alert(1)">bad</A><DT><A HREF="https://ok.org/">good</A></DL>')
  ).toHaveLength(1)
})

test('readable Markdown keeps nested folders and punctuation when imported again', () => {
  const md = exportMarkdown(backupNodes(lib))
  const nodes = importMarkdown(md)
  expect(nodes[0].title).toBe(lib.folders[0].title)
  expect(nodes[0].children![0]).toMatchObject({ title: lib.items[0].title, url: lib.items[0].url })
  expect(nodes[0].children![1].children![0].url).toBe('file:///D:/doc.pdf')
  expect(() => importMarkdown('- [bad](javascript:alert)')).toThrow('badBackup')
})

test('import writes nested bookmarks and restores their metadata under newly allocated browser IDs', async () => {
  const db = new Database(crypto.randomUUID())
  const store = previewStore(db)
  await store.create({ parentId: '1', title: 'Keep', url: 'https://keep.test/' })
  await importInto(db, store, '2', importJson(exportJson(lib)))
  const all = await readLibrary(db, store)
  expect(all.items).toHaveLength(3)
  expect(all.items[1].info.tags).toEqual(['书签', '开发'])
  expect(all.items[2].path.at(-1)).toBe('PDFs')
  expect(all.items[1].id).not.toBe('2')
})

test('a native script bookmark cannot make a portable backup executable or prevent all other links from restoring', () => {
  const mixed = indexTree([
    {
      id: '0',
      title: '',
      children: [
        {
          id: '1',
          title: 'Mixed',
          children: [
            { id: '2', title: 'Local script', url: 'javascript:alert(1)' },
            { id: '3', title: 'Usable link', url: 'https://docs.example/' },
          ],
        },
      ],
    },
  ])
  const json = exportJson(mixed)
  expect(json).not.toContain('javascript:')
  expect(importJson(json)[0].children).toHaveLength(1)
  expect(exportHtml(backupNodes(mixed))).not.toContain('javascript:')
  expect(exportMarkdown(backupNodes(mixed))).not.toContain('javascript:')
  expect(mixed.items).toHaveLength(2)
})

test('legacy workspaces preserve per-URL and inline notes without importing old sync credentials or tab history', () => {
  const input = {
    schemaVersion: 3,
    notes: { 'https://a.test/': 'Shared note' },
    sync: { gistToken: 'PRIVATE' },
    links: [{ title: 'A', url: 'https://a.test/', note: 'Stale' }],
    spaces: [{ name: 'Reading', items: [{ title: 'B', url: 'https://b.test/', note: 'Inline note' }] }],
    snapshots: [{ tabs: [{ title: 'Only in history', url: 'https://old.test/' }] }],
  }
  const nodes = importJson(JSON.stringify(input))
  expect(nodes[0].children![0].info?.note).toBe('Inline note')
  expect(nodes[1].info?.note).toBe('Shared note')
  expect(JSON.stringify(nodes)).not.toMatch(/PRIVATE|Only in history|Stale/)
})
