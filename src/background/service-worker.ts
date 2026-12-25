import { announce, nativeStore, observeBookmarks } from '../data/bookmarks'
import { database } from '../data/database'
import { forgetMetadata, pruneMissing } from '../data/library'
import { refreshRelease } from '../data/preferences'
import { openWorkbench } from '../platform/actions'
import { fetchPage } from './article'
import { cacheVisit, clip, enrichSaved } from './ingest'
import { handleRecall } from './recall'

const alarm = 'tabtidy-check-releases'
const menuId = 'save-selection'

async function ensureAlarm() {
  if (!(await chrome.alarms.get(alarm))) {
    await chrome.alarms.create(alarm, { delayInMinutes: 1, periodInMinutes: 1440 })
  }
}
chrome.runtime.onInstalled.addListener(() => {
  void ensureAlarm()
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: menuId,
      title: chrome.i18n.getMessage('excerpt'),
      contexts: ['selection'],
      documentUrlPatterns: ['http://*/*', 'https://*/*', 'file:///*'],
    })
  })
})
async function retryCleanup() {
  const { metadataCleanupFailed } = await chrome.storage.local.get('metadataCleanupFailed')
  if (!metadataCleanupFailed) return
  await pruneMissing(database, nativeStore())
  await chrome.storage.local.remove('metadataCleanupFailed')
}
chrome.runtime.onStartup.addListener(() => {
  void ensureAlarm()
  void retryCleanup().catch(() => {
    /* The retry marker remains for the next launch. */
  })
})
chrome.alarms.onAlarm.addListener((event) => {
  if (event.name === alarm)
    void refreshRelease(database).catch(() => {
      // Keep the most recent successful result; manual checks expose the error.
    })
})

chrome.action.onClicked.addListener(() => {
  void openWorkbench()
})
chrome.commands.onCommand.addListener((command) => {
  if (command === 'open-spotlight') void openWorkbench('')
})
chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== menuId) return
  const badge = (text: string) => {
    void chrome.action.setBadgeText({ text, tabId: tab?.id }).catch(() => {})
    setTimeout(() => {
      void chrome.action.setBadgeText({ text: '', tabId: tab?.id }).catch(() => {})
    }, 2500)
  }
  void clip(info, tab).then(
    () => badge('+1'),
    () => badge('!')
  )
})

observeBookmarks(() => announce())
chrome.bookmarks.onRemoved.addListener((_id, removal) => {
  void forgetMetadata(database, removal.node).catch(() =>
    chrome.storage.local.set({ metadataCleanupFailed: true })
  )
})
chrome.tabs.onUpdated.addListener((id, changes, tab) => {
  if (changes.status === 'complete' && tab.url) void cacheVisit(id, tab.url).catch(() => {})
})

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (
    message?.type === 'recall' &&
    sender.id === chrome.runtime.id &&
    sender.tab?.id !== undefined &&
    sender.frameId === 0 &&
    /^https?:\/\//.test(sender.url ?? '')
  ) {
    void handleRecall(message, sender).then(reply, () => reply(null))
    return true
  }
  if (sender.id !== chrome.runtime.id || !sender.url?.startsWith(chrome.runtime.getURL(''))) return
  if (message?.type === 'engine-tree' && sender.url === chrome.runtime.getURL('offscreen.html')) {
    void chrome.bookmarks.getTree().then(reply, () => reply(null))
    return true
  }
  if (message?.type === 'public-page') {
    const { id, url } = message.bookmark ?? {}
    if (typeof id !== 'string' || typeof url !== 'string') return
    void chrome.bookmarks
      .get(id)
      .then(async ([node]) => {
        if (node?.url !== url) throw new Error('conflict')
        reply({ page: await fetchPage(url) })
      })
      .catch((e) => reply({ error: e.message === 'skipped' ? 'skipped' : 'notHtml' }))
    return true
  }
  if (message?.type === 'enrich' && Array.isArray(message.saved)) {
    void enrichSaved(message.saved).then(
      () => reply(true),
      () => reply(false)
    )
    return true
  }
})
