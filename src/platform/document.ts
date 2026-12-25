import type { PageText } from '../core/tree'
import { canOpen, pageIdentity } from '../core/urls'
import { backgroundEngine } from './offscreen'

// Chrome executes a copy of this function in an isolated world. It must be self-contained.
export function readDocument(): PageText & { url: string } {
  const root = document.querySelector('article, main, [role="main"]') ?? document.body
  const parts: string[] = []
  let size = 0
  function collect(node: Node) {
    if (size >= 17000) return
    if (node.nodeType === 3) {
      const value = node.textContent?.replace(/\s+/g, ' ') ?? ''
      parts.push(value)
      size += value.length
      return
    }
    if (node.nodeType !== 1) return
    const el = node as Element
    if (
      el.matches(
        'script,style,iframe,object,template,nav,footer,form,input,select,button,textarea,svg,noscript,aside,[hidden],[aria-hidden=true],[contenteditable],[role=navigation]'
      )
    )
      return
    const style = getComputedStyle(el)
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return
    const block = /^(block|flex|grid|list-item|table-row)$/.test(style.display)
    if (block) parts.push('\n')
    for (const child of node.childNodes) {
      collect(child)
      if (size >= 17000) break
    }
    if (block) parts.push('\n')
  }
  if (root) collect(root)
  const description =
    document.querySelector<HTMLMetaElement>('meta[name="description"],meta[property="og:description"]')
      ?.content ?? ''
  return {
    url: location.href,
    title: document.title.slice(0, 500),
    description: description.trim().slice(0, 600),
    text: parts
      .join('')
      .replace(/[ \t]+/g, ' ')
      .replace(/ *\n+ */g, '\n')
      .trim()
      .slice(0, 16000),
    capturedAt: Date.now(),
    source: 'dom',
  }
}

export async function captureDocument(tabId: number, expectedUrl: string) {
  if (!canOpen(expectedUrl) || !/^(https?|file):/i.test(expectedUrl)) return
  try {
    const [frame] = await chrome.scripting.executeScript({ target: { tabId }, func: readDocument })
    const result = frame?.result
    if (result?.text && pageIdentity(result.url) === pageIdentity(expectedUrl)) {
      const { url: _url, ...page } = result
      try {
        page.simhash = await backgroundEngine({ kind: 'hash', title: page.title, text: page.text })
      } catch {
        // Preserve the snapshot during an extension reload. Health can rehash it later.
      }
      return page
    }
  } catch {
    /* Internal, protected, closed and ungranted tabs are not scriptable. */
  }
}
