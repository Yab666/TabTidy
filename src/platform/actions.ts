import type { PageText } from '../core/tree'
import { extension } from '../data/bookmarks'
import type { Ref } from '../data/library'

export async function openWorkbench(search?: string) {
  const suffix =
    search === undefined ? '' : '#spotlight?' + new URLSearchParams({ q: search, at: String(Date.now()) })
  return openWorkbenchTarget(suffix)
}

export async function openWorkbenchTarget(hash: string) {
  if (!extension) {
    window.open('./index.html' + hash, '_blank', 'noopener')
    return
  }
  const base = chrome.runtime.getURL('index.html')
  const tabs = await chrome.tabs.query({ currentWindow: true })
  const workspace = tabs.find((tab) => (tab.url || tab.pendingUrl)?.split('#')[0] === base)
  if (workspace?.id !== undefined) {
    await chrome.tabs.update(workspace.id, { active: true, ...(hash && { url: base + hash }) })
  } else await chrome.tabs.create({ url: base + hash })
}

export async function requestPage(bookmark: Ref): Promise<PageText> {
  const reply = await chrome.runtime.sendMessage({ type: 'public-page', bookmark })
  if (reply?.page) return reply.page
  throw new Error(reply?.error || 'notHtml')
}

export function enrichLater(saved: Ref[]) {
  if (extension && saved.length) {
    void chrome.runtime.sendMessage({ type: 'enrich', saved }).catch(() => {})
  }
}

export async function openPanel() {
  const current = await chrome.windows.getCurrent()
  if (current.id === undefined) throw new Error('panelFailed')
  await chrome.sidePanel.open({ windowId: current.id })
}
