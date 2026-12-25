import type { Suggestion } from '../core/recall'

type Task = { kind: 'recall'; query: string; url: string } | { kind: 'hash'; title: string; text: string }

async function ensureDocument() {
  const url = chrome.runtime.getURL('offscreen.html')
  await navigator.locks.request('tabtidy-offscreen', async () => {
    const found = await chrome.runtime.getContexts({
      contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
      documentUrls: [url],
    })
    if (!found.length) {
      await chrome.offscreen.createDocument({
        url,
        reasons: [chrome.offscreen.Reason.WORKERS],
        justification:
          'Keep local bookmark search in a dedicated worker while the background service sleeps.',
      })
    }
  })
}

export async function backgroundEngine<T extends Task>(
  task: T
): Promise<T['kind'] extends 'hash' ? string : Suggestion[]> {
  await ensureDocument()
  const response = await chrome.runtime.sendMessage({ type: 'engine', task })
  if (!response || response.error) throw new Error('engineFailed')
  return response.result
}
