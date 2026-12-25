import { ArrowRight, Check, Folder, Pause, Play, Save, Square, Trash2, Undo2 } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Batch } from '../core/batch'
import type { Result } from '../core/health'
import { checkBookmark } from '../platform/probe'
import { useEditor } from './Editor'
import { indexTree, scope, type Bookmark } from '../core/tree'
import { cleanUrl, duplicates } from '../core/urls'
import { cleanup, restoreTracking } from '../data/cleanup'
import { database as db } from '../data/database'
import { readLibrary } from '../data/library'
import { journalKey, undoPlan } from '../data/operations'
import {
  deleteSnapshot,
  listSnapshots,
  restoreMissing,
  saveSnapshot,
  type Snapshot,
  type SnapshotSummary,
} from '../data/snapshots'
import { Confirm, FolderSelect, IconButton, Modal, SiteIcon, domain } from './controls'
import { Header } from './Header'
import type { Key } from './i18n'
import { useApp } from './state'

const sections = ['duplicates', 'tracking', 'dead', 'backups'] as const
type Section = (typeof sections)[number]
type Check = Exclude<Section, 'backups'>

export default function Health({ section }: { section: string }) {
  const { t, library, run, store, busy, notify } = useApp()
  const [folder, setFolder] = useState('')
  const [remove, setRemove] = useState<Bookmark[]>()
  const mode = sections.find((s) => s === section) ?? 'duplicates'
  const entries = useMemo(() => scope(library, folder), [library, folder])
  async function clean(reason: Check, items: Bookmark[]) {
    setRemove(undefined)
    await run(async () => {
      const snapshot = await cleanup(db, store, reason, items)
      notify(t(reason === 'tracking' ? 'saved' : 'deleted'), {
        text: t('undo'),
        click: () =>
          void run(
            () =>
              reason === 'tracking'
                ? restoreTracking(db, store, snapshot.id)
                : restoreMissing(db, store, snapshot.id),
            t('undone')
          ),
      })
    })
  }
  async function backup() {
    await run(async () => saveSnapshot(db, await readLibrary(db, store), 'manual'), t('snapshotSaved'))
  }
  return (
    <>
      <Header title={t('health')}>
        <button className="secondary" disabled={busy} aria-label={t('backup')} onClick={() => void backup()}>
          <Save />
          <span>{t('backup')}</span>
        </button>
      </Header>
      <div className="page health">
        <div className="toolbar">
          <div className="segmented">
            {sections.map((key) => (
              <a key={key} href={'#health/' + key} aria-current={mode === key ? 'page' : undefined}>
                {t(key)}
              </a>
            ))}
          </div>
          <span className="spacer" />
          {mode !== 'backups' && (
            <FolderSelect scopes value={folder} onChange={setFolder} label={t('scope')} />
          )}
        </div>
        {mode === 'duplicates' && <Duplicates items={entries} remove={setRemove} />}
        {mode === 'tracking' && <Tracking items={entries} clean={(items) => void clean('tracking', items)} />}
        {mode === 'dead' && <Links key={folder} items={entries} remove={setRemove} />}
        {mode === 'backups' && <Snapshots />}
      </div>
      {remove && (
        <Confirm
          title={t('confirmCount', remove.length)}
          detail={t('snapshotHint')}
          danger
          close={() => setRemove(undefined)}
          action={t('remove')}
          accept={() => void clean(mode === 'dead' ? 'dead' : 'duplicates', remove)}
        />
      )}
    </>
  )
}

function Identity({ item }: { item: Bookmark }) {
  const { t } = useApp()
  return (
    <>
      <SiteIcon url={item.url} size={31} />
      <span className="identity">
        <strong className="truncate" title={item.title}>
          {item.title || domain(item.url)}
        </strong>
        <small className="truncate" title={item.path.join(' / ')}>
          {item.path.join(' / ')}
          {item.readOnly && ' · ' + t('readOnly')}
        </small>
      </span>
    </>
  )
}

function Duplicates({ items, remove }: { items: Bookmark[]; remove: (items: Bookmark[]) => void }) {
  const { t, busy } = useApp()
  const groups = useMemo(() => duplicates(items), [items])
  const [chosen, choose] = useState<Record<string, string>>({})
  return (
    <>
      <p>{t('duplicateHint')}</p>
      {!groups.length && (
        <p className="inline-note">
          <Check />
          {t('noDuplicates')}
        </p>
      )}
      {groups.map((group) => {
        const key = group[0].id
        const kept = group.find((b) => b.readOnly) ?? group.find((b) => b.id === chosen[key]) ?? group[0]
        const targets = group.filter((b) => b !== kept && !b.readOnly)
        return (
          <section className="check-group glass" key={key}>
            <div className="toolbar">
              <h3 className="truncate">{domain(group[0].url)}</h3>
              <button disabled={busy || !targets.length} onClick={() => remove(targets)}>
                {t('dedupe')} · {targets.length}
              </button>
            </div>
            <div className="duplicate-grid">
              {group.map((item) => (
                <label className="duplicate" key={item.id}>
                  <span>
                    <input
                      type="radio"
                      name={'keep-' + key}
                      checked={item === kept}
                      aria-label={t('keep') + ' ' + item.title}
                      disabled={kept.readOnly}
                      onChange={() => choose((old) => ({ ...old, [key]: item.id }))}
                    />
                    <Identity item={item} />
                  </span>
                  <small>{item.url}</small>
                  {kept === item && <strong>{t('keep')}</strong>}
                </label>
              ))}
            </div>
          </section>
        )
      })}
    </>
  )
}

function Tracking({ items, clean }: { items: Bookmark[]; clean: (items: Bookmark[]) => void }) {
  const { t, busy } = useApp()
  const affected = useMemo(
    () => items.filter((item) => !item.readOnly && cleanUrl(item.url) !== item.url),
    [items]
  )
  const [ignored, setIgnored] = useState(new Set<string>())
  const selected = affected.filter((b) => !ignored.has(b.id))
  return (
    <>
      <div className="toolbar">
        <p>{t('trackingHint')}</p>
        {affected.length > 0 && (
          <button className="primary" disabled={busy || !selected.length} onClick={() => clean(selected)}>
            {t('clean')} · {selected.length}
          </button>
        )}
      </div>
      {affected.length ? (
        <div className="rows glass">
          {affected.map((item) => (
            <label key={item.id} className="check-line health-row">
              <input
                type="checkbox"
                name="clean"
                checked={!ignored.has(item.id)}
                onChange={() => setIgnored((old) => toggled(old, item.id))}
              />
              <Identity item={item} />
              <span className="urls">
                <small>{item.url}</small>
                <span>
                  <ArrowRight />
                  {cleanUrl(item.url)}
                </span>
              </span>
            </label>
          ))}
        </div>
      ) : (
        <p className="inline-note">
          <Check />
          {t('noTracking')}
        </p>
      )}
    </>
  )
}

function toggled(old: Set<string>, key: string) {
  const next = new Set(old)
  if (!next.delete(key)) next.add(key)
  return next
}

function Links({ items, remove }: { items: Bookmark[]; remove: (entries: Bookmark[]) => void }) {
  const { t, busy, compare } = useApp()
  const edit = useEditor()
  const [results, setResults] = useState<(Result & { item: Bookmark })[]>([])
  const [selected, select] = useState(new Set<string>())
  const [state, setState] = useState<'idle' | 'running' | 'paused' | 'done' | 'stopped'>('idle')
  const [total, setTotal] = useState(items.length)
  const batch = useRef(new Batch())
  const running = state === 'running' || state === 'paused'
  useEffect(() => () => batch.current.stop(), [])
  async function start() {
    const scanner = new Batch()
    batch.current = scanner
    setState('running')
    setTotal(items.length)
    setResults([])
    select(new Set())
    await scanner.run(items, async (item, signal) => {
      const result = await checkBookmark(item, signal, compare)
      if (!scanner.stopped) setResults((old) => [...old, { ...result, item }])
    })
    if (!scanner.stopped) setState('done')
  }
  const live = new Map(items.map((b) => [b.id, b]))
  const visible = results.filter((r) => live.get(r.item.id)?.url === r.item.url)
  const broken = visible.filter((r) => r.status === 'dead' && !r.item.readOnly)
  const flagged = visible.filter((r) => r.status === 'drift' && r.evidence)
  const regular = visible.filter((r) => r.status !== 'drift')
  const targets = [...broken, ...flagged.filter((r) => !r.item.readOnly)]
  const selectedDead = targets.filter((r) => selected.has(r.item.id)).map((r) => r.item)
  return (
    <>
      <p>{t('deadHint')}</p>
      <div className="toolbar">
        {!running ? (
          <button className="primary" disabled={!items.length} onClick={() => void start()}>
            <Play />
            {t('startScan')}
          </button>
        ) : (
          <>
            <button
              onClick={() => {
                if (state === 'paused') {
                  batch.current.resume()
                  setState('running')
                } else {
                  batch.current.pause()
                  setState('paused')
                }
              }}
            >
              {state === 'paused' ? <Play /> : <Pause />}
              {t(state === 'paused' ? 'resume' : 'pause')}
            </button>
            <button
              onClick={() => {
                batch.current.stop()
                setState('stopped')
              }}
            >
              <Square />
              {t('stop')}
            </button>
          </>
        )}
        {state !== 'idle' && (
          <span role="status">
            {state === 'paused' || state === 'stopped' ? t(state) + ' · ' : ''}
            {t('checked', results.length, total)}
          </span>
        )}
        <span className="spacer" />
        {!!targets.length && (
          <>
            {!!broken.length && (
              <label className="check-line">
                <input
                  name="select-dead"
                  type="checkbox"
                  checked={broken.every((r) => selected.has(r.item.id))}
                  onChange={(e) => {
                    const next = new Set(selected)
                    for (const { item } of broken) {
                      if (e.target.checked) next.add(item.id)
                      else next.delete(item.id)
                    }
                    select(next)
                  }}
                />
                {t('selectBroken')}
              </label>
            )}
            <button
              className="danger"
              disabled={!selectedDead.length || busy || running}
              onClick={() => remove(selectedDead)}
            >
              {t('deleteSelected')}
            </button>
          </>
        )}
      </div>
      {running && <progress value={results.length} max={total} />}
      {state === 'done' && !flagged.length && !visible.some((r) => r.status === 'dead') && (
        <p>{t('noDead')}</p>
      )}
      {!!flagged.length && (
        <section className="check-group glass drift-group">
          <h2>
            {t('drift')} · {flagged.length}
          </h2>
          {flagged.map(
            ({ item, evidence }) =>
              evidence && (
                <div className="drift-entry" key={item.id} data-status="drift">
                  <label>
                    {!item.readOnly && (
                      <input
                        type="checkbox"
                        name="drift"
                        aria-label={t('choose') + ' ' + item.title}
                        checked={selected.has(item.id)}
                        onChange={() => select((old) => toggled(old, item.id))}
                      />
                    )}
                    <span>
                      <small>{t('savedTitle')}</small>
                      <strong>{item.info.page?.title || item.title || domain(item.url)}</strong>
                    </span>
                    <ArrowRight />
                    <span>
                      <small>{t('currentTitle')}</small>
                      <strong>{evidence.currentTitle || t('untitled')}</strong>
                    </span>
                  </label>
                  <div className="inline-actions">
                    <span>
                      {domain(item.url)}
                      {evidence.host && ' → ' + evidence.host}
                    </span>
                    <strong>{t(evidence.reason)}</strong>
                    {evidence.distance !== undefined && (
                      <span>{t('fingerprintDiff', evidence.distance)}</span>
                    )}
                    {item.info.page?.text && (
                      <button className="text-btn" onClick={() => edit({ kind: 'read', item, direct: true })}>
                        {t('captured')}
                      </button>
                    )}
                  </div>
                </div>
              )
          )}
        </section>
      )}
      {!!regular.length && (
        <div className="rows glass">
          {regular.map(({ item, status, code }) => (
            <div className="health-row" key={item.id}>
              {status === 'dead' && !item.readOnly && (
                <input
                  type="checkbox"
                  name="dead"
                  aria-label={t('choose') + ' ' + item.title}
                  checked={selected.has(item.id)}
                  onChange={() => select((old) => toggled(old, item.id))}
                />
              )}
              <Identity item={item} />
              <small className="truncate url-text" title={item.url}>
                {item.url}
              </small>
              <span className="indicator" data-status={status}>
                {code ? code + ' · ' : ''}
                {t(status === 'ok' ? 'healthy' : status)}
              </span>
            </div>
          ))}
        </div>
      )}
    </>
  )
}

const reasonKeys: Record<Snapshot['reason'], Key> = {
  manual: 'manual',
  organize: 'organize',
  duplicates: 'duplicates',
  tracking: 'tracking',
  dead: 'dead',
  remove: 'removeReason',
  import: 'importReason',
  enhance: 'enhance',
}
function Snapshots() {
  const { t, prefs, store, run, busy, notify, report, library } = useApp()
  const [copies, setCopies] = useState<SnapshotSummary[]>()
  const [preview, show] = useState<Snapshot>()
  const [deleting, remove] = useState<SnapshotSummary>()
  const [undoable, setUndoable] = useState<Set<string>>(new Set())
  useEffect(() => {
    let cancelled = false
    void listSnapshots(db)
      .then(async (snapshots) => {
        const active = new Set<string>()
        await Promise.all(
          snapshots.map(async (s) => {
            const key = s.reason === 'tracking' ? 'clean-' + s.id : journalKey(s.id)
            if (await db.get('settings', key)) active.add(s.id)
          })
        )
        if (!cancelled) {
          setCopies(snapshots)
          setUndoable(active)
        }
      })
      .catch(report)
    return () => {
      cancelled = true
    }
  }, [library, report])
  const contents = useMemo(() => preview && indexTree(preview.tree), [preview])
  function restore(copy: SnapshotSummary) {
    show(undefined)
    void run(async () => {
      const n = await restoreMissing(db, store, copy.id)
      notify(t('restored', n))
    })
  }
  function undo(copy: SnapshotSummary) {
    void run(
      () => (copy.reason === 'tracking' ? restoreTracking(db, store, copy.id) : undoPlan(db, store, copy.id)),
      t('undone')
    )
  }
  return (
    <>
      <p>{t('restoreHint')}</p>
      {copies?.length ? (
        <div className="rows glass">
          {copies.map((copy) => (
            <div key={copy.id} className="health-row copy">
              <span className="identity">
                <strong>
                  {t(reasonKeys[copy.reason])} · {t('total', copy.count)}
                </strong>
                <small>{new Date(copy.created).toLocaleString(prefs.locale)}</small>
              </span>
              <button onClick={() => void db.get<Snapshot>('snapshots', copy.id).then(show).catch(report)}>
                {t('previewCopy')}
              </button>
              {undoable.has(copy.id) && (
                <button disabled={busy} onClick={() => undo(copy)}>
                  <Undo2 />
                  {t('undo')}
                </button>
              )}
              <button disabled={busy} onClick={() => restore(copy)}>
                {t('restore')}
              </button>
              <IconButton label={t('remove')} icon={Trash2} onClick={() => remove(copy)} />
            </div>
          ))}
        </div>
      ) : (
        <p>{t(copies ? 'noBackup' : 'loading')}</p>
      )}
      {preview && contents && (
        <Modal title={t('previewCopy')} close={() => show(undefined)}>
          {contents.folders.map((folder) => (
            <section key={folder.id} className="snapshot-folder">
              <h3>
                <Folder />
                {folder.path.join(' / ')} · {folder.count}
              </h3>
              {contents.items
                .filter((item) => item.parentId === folder.id)
                .map((b) => (
                  <div key={b.id} className="truncate" title={b.url}>
                    {b.title} · {domain(b.url)}
                  </div>
                ))}
            </section>
          ))}
          <footer className="actions">
            <button className="primary" onClick={() => restore(preview)}>
              {t('restore')}
            </button>
          </footer>
        </Modal>
      )}
      {deleting && (
        <Confirm
          title={t('deleteCopy')}
          danger
          close={() => remove(undefined)}
          accept={() => {
            void run(() => deleteSnapshot(db, deleting.id), t('deleted'))
            remove(undefined)
          }}
        />
      )}
    </>
  )
}
