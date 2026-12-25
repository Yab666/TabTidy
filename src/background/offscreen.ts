import { suggest } from '../core/recall'
import type { Bookmark, Tree } from '../core/tree'
import { database } from '../data/database'
import { readLibrary } from '../data/library'
import { WorkerClient } from '../engine/client'

const client = new WorkerClient()
const changes = new BroadcastChannel('tabtidy-changes')
let cached: Promise<Bookmark[]> | undefined
changes.onmessage = (event) => {
  if (event.data === 'tree') {
    cached = undefined
    client.invalidate()
  }
}

async function build() {
  const { items } = await readLibrary(database, {
    read: () => chrome.runtime.sendMessage({ type: 'engine-tree' }) as Promise<Tree>,
  })
  return items
}

async function recall(query: string, url: string) {
  // Reject a result if the tree changed while indexing or searching.
  const generation = (cached ??= build())
  try {
    const items = await generation
    if (cached !== generation) return []
    const matches = await client.search(items, query, { limit: 24 })
    return cached === generation ? suggest(items, matches, query, url) : []
  } catch (error) {
    if (cached === generation) cached = undefined
    throw error
  }
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (
    sender.id !== chrome.runtime.id ||
    !sender.url?.startsWith(chrome.runtime.getURL('')) ||
    message?.type !== 'engine'
  )
    return
  const task = message.task
  const request =
    task.kind === 'hash' ? client.fingerprint(task.title, task.text) : recall(task.query, task.url)
  void request.then(
    (result) => reply({ result }),
    () => reply({ error: true })
  )
  return true
})
