import type { Library } from '../core/tree'
import { canOpen } from '../core/urls'
import type { Database } from './database'

export const knowledgeName = 'tabtidy-mcp.json'
const handleKey = 'mcp-file-handle'
const metaKey = 'mcp-sync-meta'
const readWrite = { mode: 'readwrite' } as const

interface KnowledgeHandle extends FileSystemFileHandle {
  queryPermission(options: typeof readWrite): Promise<PermissionState>
  requestPermission(options: typeof readWrite): Promise<PermissionState>
}
interface KnowledgePicker {
  showSaveFilePicker(options: {
    suggestedName: string
    types: { description: string; accept: Record<string, string[]> }[]
  }): Promise<KnowledgeHandle>
}
interface SyncMeta {
  name: string
  updatedAt: number
  fingerprint: string
}
export interface SyncStatus {
  status: 'none' | PermissionState
  name?: string
  updatedAt?: number
}

// Keep the export independent of browser settings, credentials, snapshots,
// internal tree flags and operation journals.
export function exportKnowledge(lib: Library) {
  const folders = lib.folders.map(({ id, title, ancestors }) => ({
    id,
    title,
    parentId: ancestors.at(-1) ?? null,
  }))
  const bookmarks = lib.items
    .filter((b) => canOpen(b.url))
    .map(({ id, title, parentId, url, info }) => {
      const { summary, tags, keywords, note, excerpts, page } = info
      return {
        id,
        title,
        parentId,
        url,
        info: {
          summary,
          tags,
          keywords,
          note,
          excerpts: excerpts.map(({ text, created }) => ({ text, created })),
          page: page && {
            title: page.title,
            description: page.description,
            text: page.text,
            capturedAt: page.capturedAt,
            source: page.source,
            simhash: page.simhash,
          },
        },
      }
    })
  return JSON.stringify({
    format: 'TabTidy MCP',
    version: 1,
    exportedAt: new Date().toISOString(),
    folders,
    bookmarks,
  })
}

export function clientConfig(server: string, file: string, codex: boolean) {
  const args = [server.trim() || 'mcp/server.mjs']
  if (file.trim()) args.push(file.trim())
  if (codex) return '[mcp_servers.tabtidy]\ncommand = "node"\nargs = ' + JSON.stringify(args)
  return JSON.stringify({ mcpServers: { tabtidy: { command: 'node', args } } }, null, 2)
}

export function supportsAutoSync() {
  return typeof window !== 'undefined' &&
    typeof (window as unknown as Partial<KnowledgePicker>).showSaveFilePicker === 'function'
}

// Different workbench tabs can observe the same edit. Serialize writes and
// recheck the last successful fingerprint while holding the lock.
function exclusive<T>(work: () => Promise<T>) {
  if (typeof navigator === 'undefined' || !navigator.locks) return work()
  return navigator.locks.request('tabtidy-mcp-file', work)
}

function announceSync() {
  const channel = new BroadcastChannel('tabtidy-changes')
  channel.postMessage('mcp-sync')
  channel.close()
}

export async function inspectKnowledgeFile(db: Database): Promise<SyncStatus> {
  const handle = await db.get<KnowledgeHandle>('settings', handleKey)
  if (!handle) return { status: 'none' }
  const status = await handle.queryPermission(readWrite)
  const meta = await db.get<SyncMeta>('settings', metaKey)
  return { status, name: handle.name, updatedAt: meta?.updatedAt }
}

async function writeFile(db: Database, handle: KnowledgeHandle, lib: Library, bind: boolean, force: boolean) {
  const json = exportKnowledge(lib)
  // The timestamp changes on every export. Ignore it, visits and preferences.
  const bytes = new TextEncoder().encode(json.replace(/"exportedAt":"[^"]*"/, ''))
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  const fingerprint = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
  if (!force) {
    const last = await db.get<SyncMeta>('settings', metaKey)
    if (last?.fingerprint === fingerprint) return { name: last.name, updatedAt: last.updatedAt }
  }
  const file = await handle.createWritable()
  try {
    await file.write(json)
    await file.close()
  } catch (error) {
    await file.abort?.().catch(() => {})
    throw error
  }
  const meta = { name: handle.name, updatedAt: Date.now() }
  if (bind) await db.change('settings', handleKey, () => handle)
  await db.change('settings', metaKey, () => ({ ...meta, fingerprint }))
  announceSync()
  return meta
}

export async function bindKnowledgeFile(db: Database, lib: Library) {
  const handle = await (window as unknown as KnowledgePicker).showSaveFilePicker({
    suggestedName: knowledgeName,
    types: [{ description: 'JSON', accept: { 'application/json': ['.json'] } }],
  })
  return exclusive(() => writeFile(db, handle, lib, true, true))
}

export function syncKnowledgeFile(db: Database, lib: Library, interactive = false) {
  return exclusive(async () => {
    const handle = await db.get<KnowledgeHandle>('settings', handleKey)
    if (!handle) return
    const status = interactive
      ? await handle.requestPermission(readWrite)
      : await handle.queryPermission(readWrite)
    if (status !== 'granted') {
      announceSync()
      return
    }
    return writeFile(db, handle, lib, false, interactive)
  })
}

export function unbindKnowledgeFile(db: Database) {
  return exclusive(async () => {
    await db.change('settings', handleKey, () => undefined)
    await db.change('settings', metaKey, () => undefined)
    announceSync()
  })
}
