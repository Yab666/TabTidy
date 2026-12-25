import { FileText, Tags, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { configured } from '../ai/client'
import { enrich } from '../ai/tasks'
import { Batch } from '../core/batch'
import { publicPage } from '../core/health'
import type { Bookmark } from '../core/tree'
import { extension } from '../data/bookmarks'
import { database as db } from '../data/database'
import { editInfo } from '../data/library'
import { applyEnrichment } from '../data/save'
import { requestPage } from '../platform/actions'
import { IconButton, Modal } from './controls'
import { explain } from './i18n'
import { useApp } from './state'

export type Task = 'capture' | 'enhance'
export function TaskDialog({ task, items, close }: { task: Task; items: Bookmark[]; close: () => void }) {
  const { prefs, store, t, run, notify } = useApp()
  const [progress, setProgress] = useState<number>()
  const [paused, setPaused] = useState(false)
  const [error, setError] = useState('')
  const batch = useRef(new Batch())
  const controller = useRef(new AbortController())
  useEffect(
    () => () => {
      batch.current.stop()
      controller.current.abort()
    },
    []
  )
  const capture = task === 'capture'
  function togglePause() {
    if (batch.current.paused) batch.current.resume()
    else batch.current.pause()
    setPaused(batch.current.paused)
  }
  async function start() {
    setProgress(0)
    setError('')
    try {
      if (capture) {
        let saved = 0,
          done = 0
        batch.current = new Batch()
        await batch.current.run(items, async (b) => {
          try {
            if (publicPage(b.url) && !(b.info.page?.source === 'dom' && b.info.page.text)) {
              const page = await requestPage(b)
              if (batch.current.stopped || (!page.text && !page.description)) return
              const updated = await editInfo(db, b, (info) =>
                info.page?.source === 'dom' && info.page.text ? {} : { page }
              )
              if (page.text && updated?.info.page === page) saved++
            }
          } catch {
            /* The final count distinguishes fetched pages from inaccessible ones. */
          } finally {
            setProgress(++done)
          }
        })
        notify(t('cached', saved))
      } else {
        const results = await enrich(
          prefs.model,
          items,
          (done) => setProgress(done),
          controller.current.signal
        )
        const count = await applyEnrichment(db, store, items, results)
        notify(t('enhanced', count))
      }
      close()
    } catch (e) {
      if (!controller.current.signal.aborted) {
        setError(explain(e, t))
        setProgress(undefined)
      }
    }
  }
  function stop() {
    batch.current.stop()
    controller.current.abort()
    close()
  }
  return (
    <Modal title={t(task)} close={stop} className="confirm">
      <p>
        {t('total', items.length)} · {t(capture ? 'captureHint' : 'enhanceHint')}
      </p>
      {!capture && <p>{t('modelHint')}</p>}
      {progress !== undefined && (
        <div role="status">
          <progress max={items.length} value={progress} />
          {paused && t('paused') + ' · '}{t('aiProgress', progress, items.length)}
        </div>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <footer className="actions">
        {progress === undefined ? (
          <>
            <button onClick={close}>{t('cancel')}</button>
            {!capture && !configured(prefs.model) ? (
              <a className="btn primary" href="#settings/ai" onClick={close}>
                {t('configure')}
              </a>
            ) : (
              <button className="primary" onClick={() => void run(start)}>
                {capture ? <FileText /> : <Tags />}
                {t(task)}
              </button>
            )}
          </>
        ) : (
          <>
            {capture && <button onClick={togglePause}>{t(paused ? 'resume' : 'pause')}</button>}
            <button onClick={stop}>
              <X />
              {t('stop')}
            </button>
          </>
        )}
      </footer>
    </Modal>
  )
}

export function TaskButtons({ choose, disabled }: { choose: (task: Task) => void; disabled?: boolean }) {
  const { t } = useApp()
  return (
    <>
      {extension && (
        <button disabled={disabled} onClick={() => choose('capture')}>
          <FileText />
          {t('capture')}
        </button>
      )}
      <button disabled={disabled} onClick={() => choose('enhance')}>
        <Tags />
        {t('enhance')}
      </button>
    </>
  )
}

export function SelectionTools({
  count,
  clear,
  choose,
}: {
  count: number
  clear: () => void
  choose: (task: Task) => void
}) {
  const { t } = useApp()
  return (
    <div className="selection glass">
      <strong>{t('selected', count)}</strong>
      <TaskButtons choose={choose} />
      <IconButton label={t('deselect')} icon={X} onClick={clear} />
    </div>
  )
}
