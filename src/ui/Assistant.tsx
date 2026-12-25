import {
  ArrowRight,
  ArrowUp,
  Check,
  Clock3,
  FileText,
  FolderPlus,
  Inbox,
  RotateCcw,
  Settings2,
  Square,
  Tags,
  Undo2,
} from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { configured } from '../ai/client'
import { planChanges, type Change, type Move } from '../ai/plan'
import { askAbout, propose, type Answer } from '../ai/tasks'
import type { Hit } from '../core/search'
import { scope, type Bookmark } from '../core/tree'
import { textFragment } from '../core/urls'
import { extension } from '../data/bookmarks'
import { database as db } from '../data/database'
import { applyPlan, undoPlan } from '../data/operations'
import { TaskDialog } from './BatchTools'
import { useEditor } from './Editor'
import { Header } from './Header'
import { AnswerView, BookmarkResult, organizer, question } from './SidePanel'
import { FolderSelect, IconButton, SiteIcon, domain } from './controls'
import { explain } from './i18n'
import { useApp } from './state'

type Mode = 'question' | 'organize' | 'enhance'
type Shortcut = 'chipRecent' | 'chipUnsorted' | 'chipBody'
type Turn = { query: string } & (
  | { kind: 'local'; hits: Hit[]; shortcut?: Shortcut }
  | { kind: 'ai'; partial?: string; result?: Answer; error?: string }
)

const shortcuts = { chipRecent: Clock3, chipUnsorted: Inbox, chipBody: FileText }
const presets = { byTopic: 'topicPrompt', sortLoose: 'loosePrompt', cleanNames: 'titlePrompt' } as const

export default function Assistant({ initial = '' }: { initial?: string }) {
  const { t, library, prefs, find, busy, report } = useApp()
  const edit = useEditor()
  const organizing = organizer.test(initial)
  const [mode, setMode] = useState<Mode>(organizing ? 'organize' : 'question')
  const [scopeId, setScope] = useState('')
  const [turns, setTurns] = useState<Turn[]>([])
  const [draft, setDraft] = useState('')
  const [local, setLocal] = useState(false)
  const [instruction, setInstruction] = useState(organizing ? initial : '')
  const [progress, setProgress] = useState<number>()
  const [error, setError] = useState('')
  const [plan, setPlan] = useState<Change[]>()
  const request = useRef<AbortController | undefined>(undefined)
  const sending = useRef('')
  const input = useRef<HTMLTextAreaElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const ready = configured(prefs.model)
  const ai = ready && !local
  const asking = mode === 'question'
  const pending = progress !== undefined
  const root = scopeId === '@bar' ? library.defaultFolder : scopeId
  const items = useMemo(() => scope(library, root, scopeId === '@bar'), [library, root, scopeId])
  const editable = useMemo(() => items.filter((b) => !b.readOnly).length, [items])
  const valid = useMemo(() => (scopeId ? new Set(items.map((b) => b.id)) : undefined), [items, scopeId])

  function resetPlan(value: string) {
    setInstruction(value)
    setPlan(undefined)
    setError('')
  }
  function changeScope(value: string) {
    setScope(value)
    setTurns([])
    resetPlan(instruction)
  }
  function stop() {
    request.current?.abort()
    request.current = undefined
    setProgress(undefined)
    const last = turns.at(-1)
    const keep = last?.kind === 'ai' && last.partial
    if (asking && sending.current && !keep) setDraft(draft || sending.current)
    sending.current = ''
    if (asking && last?.kind === 'ai' && !last.result && !last.error && !keep) {
      setTurns(turns.slice(0, -1))
    }
  }
  function shortcut(key: Shortcut) {
    const rows = key === 'chipRecent'
      ? [...items].sort((a, b) => (b.dateAdded ?? 0) - (a.dateAdded ?? 0))
      : key === 'chipUnsorted'
        ? items.filter((item) => item.parentId === library.defaultFolder)
        : items.filter((item) => item.info.page?.text)
    const hits = rows.map((bookmark) => ({ bookmark, score: 0 }))
    setTurns([{ query: t(key), kind: 'local', hits, shortcut: key }])
  }

  async function submit(query: string, useModel = ai) {
    if (!query || request.current) return
    const controller = new AbortController()
    const { signal } = controller
    request.current = controller
    setProgress(0)
    if (asking) {
      sending.current = query
      if (query === draft.trim()) setDraft('')
      if (useModel) setTurns([...turns, { kind: 'ai', query }])
    } else resetPlan(query)
    try {
      if (!asking) {
        const proposals = await propose(prefs.model, query, items, (n) => {
          if (!signal.aborted) setProgress(n)
        }, signal)
        if (!signal.aborted) setPlan(planChanges(library, proposals, root))
      } else if (!useModel) {
        const hits = await find(query, 12, valid)
        if (!signal.aborted) setTurns([...turns, { kind: 'local', query, hits }])
      } else {
        const context = turns
          .filter((turn) => turn.kind === 'ai' && turn.result)
          .slice(-2)
          .map((turn) => turn.query)
          .concat(query)
          .join('\n')
        const ranked = await find(context, 18, valid)
        if (signal.aborted) return
        const result = await askAbout(prefs.model, context, items, prefs.locale, signal, fetch, ranked,
          (partial) => {
            if (!signal.aborted) setTurns([...turns, { kind: 'ai', query, partial }])
          }
        )
        if (!signal.aborted) setTurns([...turns, { kind: 'ai', query, result }])
      }
    } catch (e) {
      if (signal.aborted) return
      if (!asking) setError(explain(e, t))
      else if (useModel) setTurns([...turns, { kind: 'ai', query, error: explain(e, t) }])
      else report(e)
    } finally {
      if (request.current === controller) {
        request.current = undefined
        setProgress(undefined)
        sending.current = ''
      }
    }
  }

  useEffect(() => {
    if (initial.trim() && (asking || ready)) void submit(initial.trim())
    return () => request.current?.abort()
  }, [])
  useLayoutEffect(() => {
    const el = input.current
    if (!el || CSS.supports('field-sizing', 'content')) return
    el.style.height = 'auto'
    el.style.height = el.scrollHeight + 'px'
  }, [draft, mode])
  useEffect(() => {
    const el = stage.current
    if (!el || !turns.length) return
    const turn = turns.at(-1)
    if (turn?.kind === 'ai' && turn.partial) {
      if (el.scrollHeight - el.scrollTop - el.clientHeight < 64) el.scrollTop = el.scrollHeight
      return
    }
    const last = el.lastElementChild
    if (last) el.scrollTo({
      top: last.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop - 16,
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
    })
  }, [turns, mode])

  return (
    <>
      <Header title={t('assistant')}>
        <a className="btn secondary" href="#settings/ai" title={ready ? prefs.model.model : t('configure')}
          aria-label={ready ? prefs.model.model : t('configure')}>
          <Settings2 />
          <span className="truncate">{ready ? prefs.model.model : t('configure')}</span>
        </a>
      </Header>
      <div className="page assistant">
        <div className="toolbar">
          <div className="segmented" role="group" aria-label={t('assistant')}>
            {(['question', 'organize', 'enhance'] as const).map((value) => (
              <button key={value} aria-pressed={mode === value} disabled={pending || busy}
                onClick={() => setMode(value)}>
                {t(value)}
              </button>
            ))}
          </div>
          <span className="spacer" />
          {asking && turns.length > 0 && (
            <button className="text-btn" onClick={() => {
              stop()
              setTurns([])
              setDraft('')
              input.current?.focus()
            }}>
              <RotateCcw />{t('newChat')}
            </button>
          )}
          <fieldset className="scope" disabled={pending || busy}>
            <FolderSelect value={scopeId} scopes direct label={t('chooseScope')} onChange={changeScope} />
          </fieldset>
        </div>
        {asking ? (
          <>
            <div className="chat-stage" role="log" ref={stage}>
              {turns.map((turn, i) => (
                <section key={i} className="turn">
                  <div className="msg-user">{turn.query}</div>
                  <div className="msg-reply" data-kind={turn.kind}>
                    {turn.kind === 'local' ? (
                      <LocalResults turn={turn} valid={valid} />
                    ) : turn.error ? (
                      <>
                        <p role="alert">{turn.error}</p>
                        <button className="text-btn" disabled={pending} onClick={() => {
                          setLocal(true)
                          void submit(turn.query, false)
                        }}>{t('useLocalSearch')}</button>
                      </>
                    ) : (
                      <AnswerView {...turn} onRead={(item) => edit({ kind: 'read', item, direct: true })} />
                    )}
                  </div>
                </section>
              ))}
            </div>
            <div className="chat-dock">
              {!turns.length && (
                <div className="assistant-chips">
                  {(Object.keys(shortcuts) as Shortcut[]).map((key) => {
                    const Icon = shortcuts[key]
                    return (
                      <button key={key} disabled={pending} onClick={() => shortcut(key)}>
                        <Icon />{t(key)}
                      </button>
                    )
                  })}
                </div>
              )}
              <div className="chat-composer glass">
                <textarea
                  name="question"
                  ref={input}
                  rows={1}
                  value={draft}
                  placeholder={t('askHint')}
                  aria-label={t('question')}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing || e.keyCode === 229) return
                    e.preventDefault()
                    if (!e.repeat) void submit(draft.trim())
                  }}
                />
                <div className="chat-tools">
                  {ready ? (
                    <div className="modes">
                      <button aria-pressed={!ai} disabled={pending} onClick={() => setLocal(true)}>
                        {t('local')}
                      </button>
                      <button aria-pressed={ai} disabled={pending} title={prefs.model.model}
                        onClick={() => setLocal(false)}>
                        <span className="truncate">{prefs.model.model}</span>
                      </button>
                    </div>
                  ) : (
                    <>
                      <span>{t('local')}</span>
                      <a className="text-link" href="#settings/ai">{t('configure')}</a>
                    </>
                  )}
                  {pending ? (
                    <IconButton icon={Square} className="primary stop" label={t('stop')} onClick={stop} />
                  ) : (
                    <IconButton icon={ArrowUp} className="primary send" label={t('send')}
                      disabled={!draft.trim()} onClick={() => void submit(draft.trim())} />
                  )}
                </div>
              </div>
            </div>
          </>
        ) : (
          <div className="assistant-task">
            {mode === 'enhance' ? <Enhance items={items} /> : (
              <>
                <div className="task-card glass">
                  <textarea name="question" rows={2} value={instruction} readOnly={pending || busy}
                    aria-label={t('organize')} placeholder={t('organizeHint')}
                    onChange={(e) => resetPlan(e.target.value)} />
                  <div className="assistant-chips" role="group" aria-label={t('organizePresets')}>
                    {(Object.keys(presets) as (keyof typeof presets)[]).map((key) => (
                      <button key={key} disabled={pending || busy} onClick={() => {
                        if (key === 'sortLoose') changeScope('@bar')
                        resetPlan(t(presets[key]))
                      }}>{t(key)}</button>
                    ))}
                  </div>
                  <div className="actions">
                    {!ready && <a className="btn" href="#settings/ai">{t('goSetupModel')}</a>}
                    {pending ? (
                      <>
                        <div className="progress-line" role="status">
                          {t('aiProgress', progress, editable)}
                          <progress max={editable || 1} value={progress} />
                        </div>
                        <button onClick={stop}><Square />{t('stop')}</button>
                      </>
                    ) : (
                      <button className="primary" disabled={busy || !ready || !instruction.trim() || !editable}
                        onClick={() => void submit(instruction.trim())}>
                        {t('plan')}
                      </button>
                    )}
                  </div>
                </div>
                {error && <p className="error" role="alert">{error}</p>}
              </>
            )}
          </div>
        )}
        {plan && (
          <div className="plan-preview" hidden={mode !== 'organize'}>
            {plan.length ? (
              <Diff changes={plan} close={() => setPlan(undefined)} />
            ) : <p role="status">{t('noChange')}</p>}
          </div>
        )}
      </div>
    </>
  )
}

function Enhance({ items }: { items: Bookmark[] }) {
  const { t, prefs } = useApp()
  const [open, setOpen] = useState(false)
  const ready = configured(prefs.model)
  return (
    <section className="task-card glass">
      <h2>{t('scopeCount', items.length)}</h2>
      <p>{t('enhanceHint')}</p>
      <div className="actions">
        {!ready && <a className="btn" href="#settings/ai">{t('goSetupModel')}</a>}
        <button className="primary" disabled={!items.length || !ready} onClick={() => setOpen(true)}>
          <Tags />{t('enhance')} · {items.length}
        </button>
      </div>
      {open && <TaskDialog task="enhance" items={items} close={() => setOpen(false)} />}
    </section>
  )
}

function LocalResults({ turn, valid }: { turn: Extract<Turn, { kind: 'local' }>; valid?: Set<string> }) {
  const { t, prefs, find, report } = useApp()
  const edit = useEditor()
  const { query, shortcut } = turn
  const [hits, setHits] = useState(turn.hits)
  const [limit, setLimit] = useState(6)
  const [loading, setLoading] = useState(false)
  const [more, setMore] = useState(!shortcut && turn.hits.length === 12)
  async function expand() {
    if (more && limit + 6 >= hits.length) {
      setLoading(true)
      try {
        const next = await find(query, hits.length + 12, valid)
        setMore(next.length === hits.length + 12)
        setHits(next)
      } catch (e) {
        report(e)
      } finally {
        setLoading(false)
      }
    }
    setLimit(limit + 6)
  }
  const title = shortcut === 'chipRecent' ? 'panelRecent' : shortcut === 'chipUnsorted' ? 'panelUnsorted'
    : hits.length ? 'panelMatches' : 'panelNoMatch'
  return (
    <>
      <h2>{t(title, more ? hits.length + '+' : hits.length)}</h2>
      {hits.slice(0, limit).map(({ bookmark, snippet, source, excerpt }) => {
        const passage = excerpt?.text ?? (source === 'body' ? snippet?.replace(/^…|…$/g, '') : undefined)
        return (
          <BookmarkResult key={bookmark.id} {...{ bookmark, snippet, source }} query={shortcut ? '' : query}
            anchor={passage ? textFragment(bookmark.url, passage) : undefined}
            onRead={() => edit({ kind: 'read', item: bookmark, direct: true })} />
        )
      })}
      {(limit < hits.length || more) && (
        <button className="text-btn" disabled={loading} onClick={() => void expand()}>{t('viewMore')}</button>
      )}
      {!configured(prefs.model) && !shortcut && question.test(query) && (
        <a className="text-link" href="#settings/ai">{t('setupModelForAsk')}</a>
      )}
    </>
  )
}

function Diff({ changes, close }: { changes: Change[]; close: () => void }) {
  const { t, run, store, busy, notify } = useApp()
  const [selected, select] = useState(new Set(changes.map((step) => step.key)))
  const [progress, setProgress] = useState(0)
  const [applied, setApplied] = useState('')
  const groups = new Map<string, { move?: Move; changes: Change[] }>()
  const targets = new Map(
    changes.filter((step): step is Move => step.kind === 'move').map((step) => [step.item.id, step])
  )
  for (const step of changes) {
    const move = targets.get(step.item.id)
    const path = (move ? move.path : step.item.path).join(' / ')
    const group = groups.get(path) ?? { move, changes: [] as Change[] }
    group.changes.push(step)
    groups.set(path, group)
  }
  function toggle(keys: string[], checked: boolean) {
    select((old) => {
      const next = new Set(old)
      for (const key of keys) {
        if (checked) next.add(key)
        else next.delete(key)
      }
      return next
    })
  }
  function undo(id: string) {
    void run(() => undoPlan(db, store, id), t('undone')).then((ok) => {
      if (ok) close()
    })
  }
  async function apply() {
    await run(async () => {
      const id = await applyPlan(
        db,
        store,
        changes.filter((c) => selected.has(c.key)),
        setProgress
      )
      setApplied(id)
      notify(t('applied', selected.size), { text: t('undo'), click: () => undo(id) })
    })
  }
  if (applied)
    return (
      <div className="inline-actions">
        <Check />
        {t('applied', selected.size)}
        <button onClick={() => undo(applied)} disabled={busy}>
          <Undo2 />
          {t('undo')}
        </button>
      </div>
    )
  return (
    <section className="diff">
      <div className="toolbar">
        <h2>{t('changes')}</h2>
        <label className="check-line">
          <input
            type="checkbox"
            name="all-changes"
            checked={selected.size === changes.length}
            onChange={(e) =>
              toggle(
                changes.map((c) => c.key),
                e.target.checked
              )
            }
          />
          {t('selectAll')}
        </label>
      </div>
      {Array.from(groups, ([path, group]) => (
        <div key={path} className="change-group">
          <label className="check-line">
            <input
              type="checkbox"
              name="change-group"
              checked={group.changes.every((c) => selected.has(c.key))}
              onChange={(e) =>
                toggle(
                  group.changes.map((c) => c.key),
                  e.target.checked
                )
              }
            />
            <FolderPlus />
            <strong>{path}</strong>
            {group.move?.create.length &&
            group.changes.some((c) => c.kind === 'move' && selected.has(c.key)) ? (
              <small>
                {t('create')} · {group.move.create.join(' / ')}
              </small>
            ) : null}
          </label>
          {group.changes.map((step) => (
            <label key={step.key} className="check-line step">
              <input
                type="checkbox"
                name="change"
                checked={selected.has(step.key)}
                onChange={(e) => toggle([step.key], e.target.checked)}
              />
              <SiteIcon url={step.item.url} size={26} />
              <span>
                <strong>{step.item.title || domain(step.item.url)}</strong>
                <small>
                  {step.kind === 'move' ? step.item.path.join(' / ') : t('rename')} <ArrowRight />
                  {step.kind === 'move' ? step.path.join(' / ') : step.title}
                </small>
              </span>
            </label>
          ))}
        </div>
      ))}
      <footer className="toolbar">
        <span>{busy ? t('checked', progress, selected.size) : t('snapshotHint')}</span>
        <button className="primary" onClick={() => void apply()} disabled={busy || !selected.size}>
          <Check />
          {t(extension ? 'apply' : 'applyLocal')} · {selected.size}
        </button>
      </footer>
    </section>
  )
}
