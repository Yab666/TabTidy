import { ArrowUp, BookmarkPlus, BookOpen, Expand, Quote, RotateCcw, Settings2, Square } from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { configured } from '../ai/client'
import { askAbout, type Answer } from '../ai/tasks'
import { searchQueryFromUrl } from '../content/context'
import { eligible, type Suggestion } from '../core/recall'
import type { Hit } from '../core/search'
import { scope, type Bookmark } from '../core/tree'
import { normalized, pageIdentity, textFragment } from '../core/urls'
import { extension } from '../data/bookmarks'
import { database as db } from '../data/database'
import { saveExcerpt } from '../data/excerpts'
import { editInfo } from '../data/library'
import { updatePreferences } from '../data/preferences'
import { saveTabs } from '../data/save'
import { enrichLater, openWorkbench, openWorkbenchTarget } from '../platform/actions'
import { captureDocument } from '../platform/document'
import { backgroundEngine } from '../platform/offscreen'
import { tabPages, type TabPage } from '../platform/tabs'
import { FolderSelect, IconButton, SiteIcon, domain } from './controls'
import { explain } from './i18n'
import { Highlight } from './Search'
import { useApp } from './state'

export const organizer = /整理|归类|分类|分到|放入|重命名|\b(organize|categorize|classify|move|rename)\b/i
export const question =
  /[?？]|怎么|如何|什么|哪些|总结|对比|在哪|为什么|\b(how|what|where|which|why|summarize|compare)\b/i

type Shortcut = 'chipRecent' | 'chipUnsorted'
type Turn = { query: string } & (
  | { kind: 'local'; hits: Hit[]; shortcut?: Shortcut }
  | { kind: 'ai'; partial?: string; result?: Answer; error?: string }
  | { kind: 'handoff' }
)

function useActivePage() {
  const { report } = useApp()
  const [active, setActive] = useState<TabPage>()
  useEffect(() => {
    if (!extension) return
    let generation = 0
    async function current() {
      const index = ++generation
      try {
        const tabs = await chrome.tabs.query({ active: true, currentWindow: true })
        if (index === generation) setActive(tabPages(tabs, chrome.runtime.getURL(''))[0])
      } catch (e) {
        report(e)
      }
    }
    const refresh = () => void current()
    const events = [chrome.tabs.onActivated, chrome.tabs.onUpdated, chrome.windows.onFocusChanged]
    for (const event of events) event.addListener(refresh)
    refresh()
    return () => {
      generation++
      for (const event of events) event.removeListener(refresh)
    }
  }, [report])
  return active?.supported && /^(?:https?|file):/i.test(active.url) ? active : undefined
}

function Tips({ host }: { host: string }) {
  const {
    t,
    prefs: { recall, recallUntil, mutedSites },
    change,
    report,
  } = useApp()
  const [, refresh] = useState(0)
  useEffect(() => {
    const remaining = recallUntil - Date.now()
    if (remaining <= 0) return
    const timer = setTimeout(() => refresh(Date.now()), remaining + 1)
    return () => clearTimeout(timer)
  }, [recallUntil])
  const status = !recall
    ? 'tipsOff'
    : recallUntil > Date.now()
      ? 'paused'
      : mutedSites.includes(host)
        ? 'siteMuted'
        : 'autoTips'
  const title = {
    tipsOff: t('tipsOffTip'),
    paused: t('tipsPausedTip', new Date(recallUntil).toTimeString().slice(0, 5)),
    siteMuted: t('siteMutedTip'),
    autoTips: t('tipsOnTip'),
  }
  function toggle() {
    if (status === 'siteMuted') {
      void updatePreferences(db, (value) => ({
        mutedSites: value.mutedSites.filter((site) => site !== host),
      })).catch(report)
    } else if (status === 'paused') void change({ recallUntil: 0 })
    else void change(recall ? { recall: false } : { recall: true, recallUntil: 0 })
  }
  return (
    <button className="tips" data-status={status} title={title[status]} onClick={toggle}>
      {t(status)}
    </button>
  )
}

function ActivePage({ active }: { active: TabPage }) {
  const { t, library, busy, run, store, notify, prefs } = useApp()
  const [folder, setFolder] = useState(library.defaultFolder)
  const parent = library.folders.some((f) => f.id === folder && !f.readOnly) ? folder : library.defaultFolder
  const saved = useMemo(() => {
    const url = normalized(pageIdentity(active.url))
    return library.items.find((b) => {
      try {
        return normalized(pageIdentity(b.url)) === url
      } catch {
        return false
      }
    })
  }, [active.url, library.items])
  async function save(quote: boolean) {
    await run(async () => {
      if (quote) {
        const [selection] = await chrome.scripting.executeScript({
          target: { tabId: active.id },
          func: () => ({ text: window.getSelection()?.toString(), url: location.href }),
        })
        const result = selection.result
        if (!result?.text || result.url !== active.url) throw new Error('noSelection')
        const [item, page] = await Promise.all([
          saveExcerpt(db, store, active, result.text, parent),
          captureDocument(active.id, active.url),
        ])
        const ref = { id: item.id, url: item.url! }
        if (page) await editInfo(db, ref, { page })
        if (prefs.autoEnrich) enrichLater([ref])
        notify(t('clipped'))
      } else {
        const { saved, cached } = await saveTabs(db, store, [active], parent)
        if (prefs.autoEnrich) enrichLater(saved)
        notify(t('tabsDone', 1, 1, cached))
      }
    })
  }
  return (
    <section className="active-page glass">
      <div className="page-head">
        <SiteIcon url={active.url} size={24} />
        <div>
          <strong className="truncate" title={active.title}>
            {active.title}
          </strong>
          <small className="truncate">{domain(active.url)}</small>
        </div>
        {saved && (
          <span className="saved" title={saved.path.join(' / ')}>
            {t('inLibrary')}
          </span>
        )}
      </div>
      <div className="page-actions">
        <FolderSelect value={parent} onChange={setFolder} label={t('destination')} />
        <button className="primary" disabled={busy || !parent} onClick={() => void save(false)}>
          <BookmarkPlus />
          {t('saveShort')}
        </button>
        <button title={t('selection')} disabled={busy || !parent} onClick={() => void save(true)}>
          <Quote />
          {t('clipShort')}
        </button>
      </div>
    </section>
  )
}

interface ResultProps {
  bookmark: Bookmark
  query: string
  snippet?: string
  anchor?: string
  source?: Hit['source']
  quote?: string
  onRead?: () => void
}

export function BookmarkResult({ bookmark: item, query, snippet, source, anchor, quote, onRead }: ResultProps) {
  const { t, open, report } = useApp()
  return (
    <div className="panel-result">
      <button className="hit" onClick={() => open(item, anchor)}>
        <SiteIcon url={item.url} size={26} />
        <span className="hit-body">
          <strong className="truncate">
            <Highlight value={item.title || domain(item.url)} query={query} />
          </strong>
          {snippet && source !== 'title' ? (
            <span className="hit-source">
              {source && <b>{t(source)}</b>}
              <Highlight value={snippet} query={query} />
            </span>
          ) : (
            <span className="truncate">
              {domain(item.url)} · {item.path.join(' / ')}
            </span>
          )}
        </span>
      </button>
      {item.info.page?.text && (
        <IconButton
          label={t('read')}
          icon={BookOpen}
          onClick={onRead ?? (() =>
            void openWorkbenchTarget('#library?read=' + encodeURIComponent(item.id)).catch(report)
          )}
        />
      )}
      {quote && (
        <button className="quote" onClick={() => open(item, textFragment(item.url, quote))}>
          <Quote />
          {quote}
        </button>
      )}
    </div>
  )
}

function Related({ active }: { active: TabPage }) {
  const { t, library, report } = useApp()
  const query = searchQueryFromUrl(new URL(active.url)) ?? active.title
  const [results, setResults] = useState<Suggestion[]>([])
  useEffect(() => {
    setResults([])
    if (!eligible(query) || !library.items.length) return
    let current = true
    // The offscreen worker runs suggest() on the raw WASM scores.
    void backgroundEngine({ kind: 'recall', query, url: active.url }).then(
      (items) => {
        if (current) setResults(items)
      },
      (error) => {
        if (current) report(error)
      }
    )
    return () => {
      current = false
    }
  }, [active.url, query, library.items, report])
  const cards = results.flatMap(({ id, url, snippet, anchor }) => {
    const bookmark = library.items.find((b) => b.id === id && b.url === url)
    return bookmark ? [<BookmarkResult key={id} {...{ bookmark, snippet, anchor, query }} />] : []
  })
  return cards.length ? (
    <section className="related">
      <h2>{t('relatedHere')}</h2>
      {cards}
    </section>
  ) : null
}

export function AnswerView({ result, partial, query, onRead }: {
  result?: Answer
  partial?: string
  query: string
  onRead?: (bookmark: Bookmark) => void
}) {
  const { t } = useApp()
  if (!result && !partial) return <p role="status">{t('thinking')}</p>
  return (
    <>
      <p className="answer prose">{result?.answer ?? partial}</p>
      {result && (result.hits.length ? <h2>{t('citedSources')}</h2> : <small>{t('noSources')}</small>)}
      {result?.hits.map(({ bookmark, quote }) => (
        <BookmarkResult key={bookmark.id} {...{ bookmark, quote, query }}
          onRead={onRead && (() => onRead(bookmark))} />
      ))}
    </>
  )
}

function Reply({ turn, local }: { turn: Turn; local: () => void }) {
  const { t, prefs, report } = useApp()
  const ready = configured(prefs.model)
  const settings = () => void openWorkbenchTarget('#settings/ai').catch(report)
  const { query } = turn
  if (turn.kind === 'handoff') {
    const preview = () => void openWorkbenchTarget('#assistant?q=' + encodeURIComponent(query)).catch(report)
    return (
      <>
        <p>{t(ready ? 'organizeInFull' : 'organizeNeedsModel')}</p>
        <button className="primary" onClick={ready ? preview : settings}>
          {t(ready ? 'openOrganize' : 'goSetupModel')}
        </button>
      </>
    )
  }
  if (turn.kind === 'ai') {
    if (turn.error)
      return (
        <>
          <p role="alert">{turn.error}</p>
          <button className="text-btn" onClick={local}>
            {t('useLocalSearch')}
          </button>
        </>
      )
    return <AnswerView {...turn} />
  }
  const { hits, shortcut } = turn
  const title =
    shortcut === 'chipRecent'
      ? 'panelRecent'
      : shortcut === 'chipUnsorted'
        ? 'panelUnsorted'
        : hits.length
          ? 'panelMatches'
          : 'panelNoMatch'
  return (
    <>
      <h2>{t(title, hits.length > 8 ? '8+' : hits.length)}</h2>
      {hits.slice(0, 8).map(({ bookmark, source, snippet, excerpt }) => {
        const passage = excerpt?.text ?? (source === 'body' ? snippet?.replace(/^…|…$/g, '') : undefined)
        return (
          <BookmarkResult
            key={bookmark.id}
            {...{ bookmark, source, snippet }}
            query={shortcut ? '' : query}
            anchor={passage ? textFragment(bookmark.url, passage) : undefined}
          />
        )
      })}
      {hits.length > 8 && (
        <button className="text-btn" onClick={() => void openWorkbench(query).catch(report)}>
          {t('openAllMatches')}
        </button>
      )}
      {!ready && !shortcut && question.test(query) && (
        <button className="text-btn" onClick={settings}>
          {t('setupModelForAsk')}
        </button>
      )}
    </>
  )
}

export function SidePanel() {
  const { t, library, find, prefs, report } = useApp()
  const active = useActivePage()
  const [turns, setTurns] = useState<Turn[]>([])
  const [draft, setDraft] = useState('')
  const [local, setLocal] = useState(false)
  const [pending, setPending] = useState(false)
  const request = useRef<AbortController | undefined>(undefined)
  const stage = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const ready = configured(prefs.model)
  const ai = ready && !local
  const last = turns.at(-1)
  const search = draft.trim() || (last?.kind === 'local' && !last.shortcut ? last.query : '')
  const settings = () => void openWorkbenchTarget('#settings/ai').catch(report)

  useEffect(() => () => request.current?.abort(), [])
  useLayoutEffect(() => {
    const el = input.current!
    el.style.height = 'auto'
    if (draft && !CSS.supports('field-sizing', 'content')) el.style.height = el.scrollHeight + 'px'
  }, [draft])
  useEffect(() => {
    const el = stage.current!
    if (last?.kind === 'ai' && last.partial) {
      if (el.scrollHeight - el.scrollTop - el.clientHeight < 64) el.scrollTop = el.scrollHeight
      return
    }
    const smooth = turns.length && !matchMedia('(prefers-reduced-motion: reduce)').matches
    el.scrollTo({ top: turns.length ? el.scrollHeight : 0, behavior: smooth ? 'smooth' : 'instant' })
  }, [turns])

  function stop() {
    if (!request.current) return
    request.current.abort()
    request.current = undefined
    setPending(false)
    if (last?.kind === 'ai' && last.partial) return
    setTurns((old) => old.slice(0, -1))
    setDraft((text) => text || last?.query || '')
  }

  function shortcut(key: Shortcut) {
    if (request.current) return
    const rows =
      key === 'chipRecent'
        ? [...library.items].sort((a, b) => (b.dateAdded ?? 0) - (a.dateAdded ?? 0))
        : scope(library, library.defaultFolder, true)
    const hits = rows.slice(0, 8).map((bookmark) => ({ bookmark, score: 0 }))
    setTurns([{ kind: 'local', query: t(key), shortcut: key, hits }])
  }

  async function submit(query = draft.trim(), forceLocal = false) {
    if (!query || request.current) return
    if (!forceLocal && query === draft.trim()) setDraft('')
    if (!forceLocal && organizer.test(query)) {
      setTurns((old) => [...old, { kind: 'handoff', query }])
      return
    }
    const controller = new AbortController()
    request.current = controller
    const { signal } = controller
    const ask = ai && !forceLocal
    try {
      if (!ask) {
        const hits = await find(query, 9)
        if (!signal.aborted) setTurns((old) => [...old, { kind: 'local', query, hits }])
        return
      }
      setPending(true)
      const turn: Turn = { kind: 'ai', query }
      setTurns((old) => [...old, turn])
      const context = turns
        .filter((item) => item.kind === 'ai' && item.result)
        .slice(-2)
        .map((item) => item.query)
        .concat(query)
        .join('\n')
      const ranked = await find(context, 18)
      if (signal.aborted) return
      const result = await askAbout(prefs.model, context, library.items, prefs.locale, signal, fetch, ranked,
        (partial) => {
          if (!signal.aborted) setTurns((old) => [...old.slice(0, -1), { ...turn, partial }])
        }
      )
      if (!signal.aborted) setTurns((old) => [...old.slice(0, -1), { ...turn, result }])
    } catch (error) {
      if (signal.aborted) return
      if (!ask) report(error)
      else setTurns((old) => [...old.slice(0, -1), { kind: 'ai', query, error: explain(error, t) }])
    } finally {
      if (request.current === controller) {
        request.current = undefined
        setPending(false)
      }
    }
  }

  function localMode() {
    if (pending) stop()
    setLocal(true)
  }

  return (
    <main className="panel">
      <header className="panel-top">
        {extension && <Tips host={active ? new URL(active.url).hostname : ''} />}
        <div>
          {last && (
            <IconButton
              icon={RotateCcw}
              label={t('newChat')}
              onClick={() => {
                stop()
                setTurns([])
                setDraft('')
                input.current?.focus()
              }}
            />
          )}
          <IconButton icon={Settings2} label={t('settings')} onClick={settings} />
          <IconButton
            icon={Expand}
            label={t('workspace')}
            onClick={() =>
              void (search ? openWorkbench(search) : openWorkbenchTarget('#library')).catch(report)
            }
          />
        </div>
      </header>
      <div className="panel-stage" ref={stage}>
        {active && <ActivePage active={active} />}
        {!last ? (
          <>
            {active && <Related key={active.url} active={active} />}
            <div className="shortcuts">
              <button onClick={() => shortcut('chipRecent')}>{t('chipRecent')}</button>
              <button onClick={() => shortcut('chipUnsorted')}>{t('chipUnsorted')}</button>
              <button onClick={() => void submit(t('chipOrganize'))}>{t('chipOrganize')}</button>
            </div>
          </>
        ) : (
          <div role="log">
            {turns.map((turn, index) => (
              <section key={index} className="panel-turn">
                <div className="msg-user">{turn.query}</div>
                <div className="msg-reply" data-kind={turn.kind}>
                  <Reply
                    turn={turn}
                    local={() => {
                      localMode()
                      void submit(turn.query, true)
                    }}
                  />
                </div>
              </section>
            ))}
          </div>
        )}
      </div>
      <footer className="panel-composer glass">
        <textarea
          name="panel-query"
          ref={input}
          rows={1}
          value={draft}
          placeholder={t(ai ? 'panelAiHint' : 'panelLocalHint')}
          aria-label={t(ai ? 'panelAiHint' : 'panelLocalHint')}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing || e.keyCode === 229) return
            e.preventDefault()
            if (!e.repeat) void submit()
          }}
        />
        <div className="composer-tools">
          {ready ? (
            <div className="modes">
              <button aria-pressed={!ai} onClick={localMode}>
                {t('local')}
              </button>
              <button aria-pressed={ai} title={prefs.model.model} onClick={() => setLocal(false)}>
                <span className="truncate">{prefs.model.model}</span>
              </button>
            </div>
          ) : (
            <>
              <span>{t('local')}</span>
              <button className="text-btn" onClick={settings}>
                {t('setupModel')}
              </button>
            </>
          )}
          {pending ? (
            <IconButton icon={Square} className="primary stop" label={t('stop')} onClick={stop} />
          ) : (
            <IconButton
              icon={ArrowUp}
              className="primary send"
              label={t('send')}
              disabled={!draft.trim()}
              onClick={() => void submit()}
            />
          )}
        </div>
      </footer>
    </main>
  )
}
