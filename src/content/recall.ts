/// <reference types="vite/client" />
import type { Suggestion } from '../core/recall'
import css from './recall.css?inline'

// Manifest content scripts are classic scripts. Give the shared parser its
// own Vite module id here so Rollup inlines it instead of emitting an import.
const { pageQuery } = import.meta.glob<typeof import('./context')>('./context.ts', {
  eager: true,
  query: '?content',
})['./context.ts']

interface Response {
  en: boolean
  theme: string
  matches: Pick<Suggestion, 'id' | 'title' | 'snippet' | 'offline'>[]
}

function send(action: string, fields = {}) {
  return chrome.runtime.sendMessage({ type: 'recall', action, ...fields })
}

function show({ en, theme, matches }: Response) {
  const host = document.createElement('div')
  host.id = 'tabtidy-recall'
  const root = host.attachShadow({ mode: 'closed' })
  const sheet = new CSSStyleSheet()
  sheet.replaceSync(css)
  root.adoptedStyleSheets = [sheet]
  const box = document.createElement('section')
  box.className = theme
  box.lang = en ? 'en' : 'zh-CN'
  box.setAttribute('aria-label', 'TabTidy')
  const button = (text: string, action: () => void) => {
    const b = document.createElement('button')
    b.textContent = text
    b.type = 'button'
    b.onclick = (e) => {
      if (e.isTrusted) action()
    }
    return b
  }
  const details = document.createElement('div')
  details.hidden = true
  const header = document.createElement('header')
  const count = matches.length
  const title = en
    ? count + ' related bookmark' + (count === 1 ? '' : 's')
    : '收藏里有 ' + count + ' 条相关内容'
  const toggle = button(title, () => {
    details.hidden = !details.hidden
    toggle.setAttribute('aria-expanded', String(!details.hidden))
  })
  toggle.setAttribute('aria-expanded', 'false')
  toggle.className = 'toggle'
  function dismiss(action: string) {
    void send(action)
      .then((ok) => {
        if (!ok && action === 'mute') return failed()
        host.remove()
      })
      .catch(failed)
  }
  const close = button('×', () => dismiss('close'))
  close.title = en ? 'Pause for 30 minutes' : '关闭并暂停提示 30 分钟'
  close.setAttribute('aria-label', close.title)
  close.className = 'close'
  header.append(toggle, close)
  const error = document.createElement('span')
  error.setAttribute('role', 'status')
  function failed() {
    error.textContent = en ? 'Reload the page to try again.' : '操作失败，请刷新网页重试。'
    details.hidden = false
    toggle.setAttribute('aria-expanded', 'true')
  }
  for (const item of matches) {
    const card = document.createElement('article')
    const open = (action: string) => {
      void send(action, { id: item.id })
        .then((ok) => {
          if (!ok) failed()
        })
        .catch(failed)
    }
    const link = button(item.title, () => open('open'))
    link.title = item.title
    link.className = 'title'
    const passage = document.createElement('p')
    passage.textContent = item.snippet
    card.append(link, passage)
    if (item.offline) card.append(button(en ? 'Read offline' : '离线阅读快照', () => open('read')))
    details.append(card)
  }
  const mute = button(en ? 'Mute this website' : '不再提示此网站', () => dismiss('mute'))
  mute.className = 'mute'
  details.append(mute, error)
  box.append(header, details)
  box.onkeydown = (event) => {
    if (event.key === 'Escape' && event.isTrusted) {
      event.stopPropagation()
      if (details.hidden) dismiss('close')
      else {
        details.hidden = true
        toggle.setAttribute('aria-expanded', 'false')
        toggle.focus()
      }
    }
  }
  root.append(box)
  document.documentElement.append(host)
  return host
}

function watchPage() {
  let page = ''
  let overlay: HTMLElement | undefined
  let timer: number
  let idle: number

  function schedule() {
    if (page === location.href) return
    overlay?.remove()
    cancelIdleCallback(idle)
    page = ''
    if (document.hidden) return
    const url = (page = location.href)
    idle = requestIdleCallback(
      async () => {
        try {
          if (url !== location.href) return
          const query = pageQuery(new URL(url), document)
          if (!query) return
          const data = (await send('match', { query })) as Response | null
          if (data?.matches.length && url === location.href && !document.getElementById('tabtidy-recall'))
            overlay = show(data)
        } catch {
          // An extension reload must never interrupt the host page.
        }
      },
      { timeout: 2400 }
    )
  }

  function checkSoon() {
    clearTimeout(timer)
    timer = window.setTimeout(schedule, 180)
  }
  // currententrychange covers pushState and replaceState, including script-only
  // navigation. No polling or DOM observers on busy pages.
  const { navigation } = window as Window & { navigation?: EventTarget }
  navigation?.addEventListener('currententrychange', schedule)
  for (const type of ['popstate', 'hashchange', 'pageshow']) window.addEventListener(type, schedule)
  for (const type of ['click', 'keyup', 'submit']) document.addEventListener(type, checkSoon, true)
  document.addEventListener('visibilitychange', schedule)
  schedule()
}

if (window === window.top && document.contentType === 'text/html') watchPage()
