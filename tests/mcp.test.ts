import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { afterEach, expect, test, vi } from 'vitest'
import { indexTree } from '../src/core/tree'
import type { Database } from '../src/data/database'
import {
  bindKnowledgeFile, clientConfig, exportKnowledge, inspectKnowledgeFile, knowledgeName,
  supportsAutoSync, syncKnowledgeFile, unbindKnowledgeFile,
} from '../src/data/knowledge'

afterEach(() => { vi.unstubAllGlobals() })

function memoryFile() {
  // A plain mock with methods cannot be structured-cloned like a native handle.
  const settings = new Map<string, unknown>()
  const db = {
    async get(store: string, key: string) {
      expect(store).toBe('settings')
      return settings.get(key)
    },
    async change(store: string, key: string, edit: (current: unknown) => unknown) {
      expect(store).toBe('settings')
      const next = edit(settings.get(key))
      if (next === undefined) settings.delete(key)
      else settings.set(key, next)
      return next
    },
  } as unknown as Database
  const files: string[] = []
  let permission: PermissionState = 'granted'
  const close = vi.fn(async () => {})
  const handle = {
    name: '我的收藏.json',
    queryPermission: vi.fn(async () => permission),
    requestPermission: vi.fn(async () => (permission = 'granted')),
    async createWritable() {
      let buffer = ''
      return {
        async write(text: string) { buffer = text },
        async close() {
          await close()
          files.push(buffer)
        },
      }
    },
  }
  const picker = vi.fn(async () => handle)
  vi.stubGlobal('window', { showSaveFilePicker: picker })
  const lib = indexTree([{ id: '0', title: '', children: [{
    id: '1', title: '阅读', children: [{ id: '2', title: '文档', url: 'https://docs.example/' }],
  }] }])
  return { db, settings, handle, files, picker, lib, close, setPermission: (p: PermissionState) => { permission = p } }
}

test('MCP links a JSON handle, skips unchanged content and only requests permission on explicit sync', async () => {
  expect(supportsAutoSync()).toBe(false)
  const { db, lib, picker, settings, handle, files, setPermission } = memoryFile()
  expect(supportsAutoSync()).toBe(true)
  expect(await inspectKnowledgeFile(db)).toEqual({ status: 'none' })
  const meta = await bindKnowledgeFile(db, lib)
  expect(picker).toHaveBeenCalledWith({
    suggestedName: knowledgeName, types: [{ description: 'JSON', accept: { 'application/json': ['.json'] } }],
  })
  expect(settings.get('mcp-file-handle')).toBe(handle)
  expect(meta).toEqual({ name: handle.name, updatedAt: expect.any(Number) })
  expect(settings.get('mcp-sync-meta')).toMatchObject(meta)
  expect(await inspectKnowledgeFile(db)).toEqual({ status: 'granted', ...meta })
  expect(handle.queryPermission).toHaveBeenCalledWith({ mode: 'readwrite' })
  const matches = () => expect(JSON.parse(files.at(-1)!)).toEqual({
    ...JSON.parse(exportKnowledge(lib)), exportedAt: expect.any(String),
  })
  matches()
  lib.items[0].info.visits++
  await syncKnowledgeFile(db, lib)
  expect(files).toHaveLength(1)
  lib.items[0].info.excerpts.push({ text: '更新的摘录', created: 2 })
  await syncKnowledgeFile(db, lib)
  expect(files).toHaveLength(2)
  matches()
  lib.items[0].info.note = '新的备注'
  for (const status of ['prompt', 'denied'] as const) {
    setPermission(status)
    expect((await inspectKnowledgeFile(db)).status).toBe(status)
    await syncKnowledgeFile(db, lib)
    expect(files).toHaveLength(2)
    expect(handle.requestPermission).not.toHaveBeenCalled()
  }
  await syncKnowledgeFile(db, lib, true)
  expect(handle.requestPermission).toHaveBeenCalledWith({ mode: 'readwrite' })
  expect((await inspectKnowledgeFile(db)).status).toBe('granted')
  expect(files).toHaveLength(3)
  matches()
  await unbindKnowledgeFile(db)
  expect(settings.size).toBe(0)
  expect(await inspectKnowledgeFile(db)).toEqual({ status: 'none' })
  await syncKnowledgeFile(db, lib, true)
  expect(files).toHaveLength(3)
})

test('failed file commits do not bind a file or mark a new export as synced', async () => {
  const { db, lib, close, files, settings } = memoryFile()
  close.mockRejectedValueOnce(new Error('disk'))
  await expect(bindKnowledgeFile(db, lib)).rejects.toThrow('disk')
  expect(settings.size).toBe(0)
  await bindKnowledgeFile(db, lib)
  const original = settings.get('mcp-sync-meta')
  lib.items[0].title = '改名'
  close.mockRejectedValueOnce(new Error('disk'))
  await expect(syncKnowledgeFile(db, lib)).rejects.toThrow('disk')
  expect(settings.get('mcp-sync-meta')).toEqual(original)
  await syncKnowledgeFile(db, lib)
  expect(files).toHaveLength(2)
  expect(JSON.parse(files[1]).bookmarks[0].title).toBe('改名')
})

test('MCP export omits private configuration and produces escaped JSON / TOML paths', () => {
  const path = 'D:\\Local Data\\TabTidy\\mcp\\server.mjs'
  const args = [path, 'D:\\docs\\index.json']
  expect(JSON.parse(clientConfig(path, args[1], false)).mcpServers.tabtidy.args).toEqual(args)
  expect(clientConfig(path, args[1], true)).toContain('args = ' + JSON.stringify(args))
  const data = Object.assign(indexTree([]), { model: { key: 'private setting' } })
  expect(exportKnowledge(data)).not.toContain('private setting')
})

test('stdio child negotiates MCP, loads the actual WASM and refreshes a replaced export', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'tabtidy-stdio-'))
  const path = join(dir, '知识库 index.json')
  const child = spawn(process.execPath, ['mcp/server.mjs', path], { stdio: 'pipe', windowsHide: true })
  const exit = once(child, 'exit')
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  let diagnostic = ''
  child.stderr.on('data', (data) => {
    diagnostic += data
  })
  const send = (packet: object) => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...packet }) + '\n')
  let serial = 0
  async function rpc(method: string, params = {}) {
    const id = serial++
    send({ id, method, params })
    const packet = JSON.parse((await lines.next()).value)
    expect(packet).toMatchObject({ id, jsonrpc: '2.0' })
    return packet
  }
  async function call(name: string, args = {}) {
    const response = await rpc('tools/call', { name, arguments: args })
    expect(response.result.isError).toBe(false)
    return JSON.parse(response.result.content[0].text)
  }
  try {
    child.stdin.write('invalid\n')
    expect(JSON.parse((await lines.next()).value).error.code).toBe(-32700)
    expect((await rpc('tools/list')).error.code).toBe(-32002)
    const params = {
      protocolVersion: '2025-11-25',
      capabilities: {},
      clientInfo: { name: 'test', version: '1' },
    }
    expect((await rpc('initialize', params)).result).toMatchObject({
      protocolVersion: params.protocolVersion,
      capabilities: { tools: {} },
    })
    send({ method: 'notifications/initialized' })
    expect((await rpc('ping')).result).toEqual({})
    expect((await rpc('tools/list')).result.tools.map((tool: { name: string }) => tool.name)).toEqual([
      'search_bookmarks',
      'read_bookmark_snapshot',
      'list_highlights',
      'list_folders',
    ])
    expect((await rpc('tools/call', { name: 'list_folders' })).result.isError).toBe(true)
    const lib = indexTree([
      {
        id: '0',
        title: '',
        children: [
          {
            id: '1',
            title: 'Docs',
            children: [
              {
                id: '2',
                title: '开发',
                children: [
                  {
                    id: '6',
                    title: '系统编程',
                    children: [{ id: '3', title: 'Quickstart', url: 'https://demo.example/' }],
                  },
                ],
              },
              { id: '4', title: 'Rust 文档', url: 'https://example.com' },
              { id: '5', title: 'Empty', children: [] },
            ],
          },
        ],
      },
    ])
    const item = lib.items[0]
    const text = '数据'.repeat(5000) + '异步程序的生命周期'
    item.info.page = { source: 'dom', title: item.title, description: '', capturedAt: 1, text }
    item.info.tags.push('WASM')
    item.info.excerpts.push({ text: 'Rust 读取示例', created: 5 })
    await writeFile(path, exportKnowledge(lib))
    const result = await call('search_bookmarks', {
      query: '生命周期',
      folder: 'Docs/开发',
      tag: 'wasm',
      limit: 1,
    })
    expect(result.matches).toHaveLength(1)
    expect(result.matches[0]).toMatchObject({
      id: '3',
      source: 'body',
      snippet: expect.stringContaining('生命周期'),
    })
    expect(result.matches[0].score).toBeGreaterThan(0)
    expect((await call('search_bookmarks', { query: 'Rust', folder: '5' })).matches).toEqual([])
    expect((await call('read_bookmark_snapshot', { url: item.url })).text).toBe(text)
    expect((await call('read_bookmark_snapshot', { id: '4' })).available).toBe(false)
    expect((await call('list_highlights', { query: 'Rust', limit: 1 })).highlights[0].anchor).toContain(
      '#:~:text=Rust%20'
    )
    const folders = await call('list_folders')
    expect(folders.folders[0]).toMatchObject({
      count: 2,
      directCount: 1,
      children: [{ count: 1, directCount: 0, children: [{ count: 1, directCount: 1 }] }, { count: 0 }],
    })
    for (const args of [{ limit: 0 }, { query: 'test', limit: 101 }, { query: 'test', path: '../' }]) {
      expect((await rpc('tools/call', { name: 'search_bookmarks', arguments: args })).error.code).toBe(-32602)
    }
    expect(
      (await rpc('tools/call', { name: 'read_bookmark_snapshot', arguments: { id: '3', url: item.url } }))
        .error.code
    ).toBe(-32602)
    expect((await rpc('unavailable')).error.code).toBe(-32601)
    await writeFile(path, exportKnowledge(indexTree([])))
    expect((await call('list_folders')).count).toBe(0)
  } finally {
    child.stdin.end()
    const [code] = await exit
    await rm(dir, { recursive: true, force: true })
    expect(diagnostic).toBe('')
    expect(code).toBe(0)
  }
}, 15000)
