import { X } from 'lucide-react'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import type { Release } from '../core/releases'
import { useFinder } from './useSearch'
import type { Bookmark, Library } from '../core/tree'
import { canOpen } from '../core/urls'
import { announce, extension, nativeStore, observeBookmarks, previewStore } from '../data/bookmarks'
import { database as db } from '../data/database'
import { supportsAutoSync, syncKnowledgeFile } from '../data/knowledge'
import { editInfo, readLibrary } from '../data/library'
import { initial, preferences, readRelease, updatePreferences, type Preferences } from '../data/preferences'
import { explain, translator } from './i18n'

interface Notice {
  message: string
  action?: { text: string; click: () => void }
  error?: boolean
}
const empty: Library = { tree: [], items: [], folders: [], defaultFolder: '' }

function useWorkspace() {
  const [prefs, setPrefs] = useState(initial)
  const [library, setLibrary] = useState(empty)
  const [release, setRelease] = useState<Release>()
  const [notice, setNotice] = useState<Notice>()
  const [loaded, setLoaded] = useState(false)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const editing = useRef(false)
  const revision = useRef(0)
  const t = useMemo(() => translator(prefs.locale), [prefs.locale])
  const store = useMemo(
    () => (extension ? nativeStore() : previewStore(db, prefs.locale === 'en')),
    [prefs.locale]
  )
  const notify = useCallback(
    (message: string, action?: Notice['action']) => setNotice({ message, action }),
    []
  )
  const report = useCallback((error: unknown) => setNotice({ message: explain(error, t), error: true }), [t])
  const { find, compare } = useFinder(library.items, report)
  const refresh = useCallback(async () => {
    const seq = ++revision.current
    const fresh = await readLibrary(db, store)
    if (seq === revision.current) {
      setLibrary(fresh)
      setLoaded(true)
      setFailed(false)
    }
  }, [store])
  const readSettings = useCallback(async () => {
    const settings = await preferences(db)
    setPrefs(settings)
    setRelease(await readRelease(db, settings.repo))
  }, [])

  useEffect(() => {
    let timer: number | undefined
    function schedule() {
      if (editing.current) return
      clearTimeout(timer)
      timer = window.setTimeout(() => {
        void refresh().catch(report)
      }, 38)
    }
    const stop = extension ? observeBookmarks(schedule) : undefined
    const channel = new BroadcastChannel('tabtidy-changes')
    channel.onmessage = (e) => {
      if (e.data === 'tree') schedule()
      if (e.data === 'settings' || e.data === 'release') void readSettings().catch(report)
    }
    void Promise.all([refresh(), readSettings()]).catch((error) => {
      setFailed(true)
      report(error)
    })
    return () => {
      revision.current++
      clearTimeout(timer)
      channel.close()
      stop?.()
    }
  }, [refresh, readSettings, report])

  useEffect(() => {
    if (!loaded || document.documentElement.dataset.surface === 'panel' || !supportsAutoSync()) return
    const timer = window.setTimeout(() => {
      // Never request permission or interrupt browsing from a background sync.
      void syncKnowledgeFile(db, library, false).catch(() => {})
    }, 1000)
    return () => clearTimeout(timer)
  }, [loaded, library])

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = prefs.theme
    document.documentElement.dataset.wallpaper = String(prefs.wallpaper)
    document.documentElement.lang = prefs.locale
    const colors = { light: '#edf4fc', graphite: '#28292d', navy: '#14233e', warm: '#2b2421' }
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', colors[prefs.theme])
  }, [prefs.theme, prefs.wallpaper, prefs.locale])
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(undefined), notice.action || notice.error ? 12000 : 3600)
    return () => clearTimeout(timer)
  }, [notice])

  const change = useCallback(
    async (patch: Partial<Preferences>) => {
      try {
        const next = await updatePreferences(db, patch)
        setPrefs(next)
        if (patch.repo) setRelease(await readRelease(db, next.repo))
        return true
      } catch (error) {
        report(error)
        return false
      }
    },
    [report]
  )
  const run = useCallback(
    async (work: () => Promise<unknown>, success?: string) => {
      if (editing.current) return false
      editing.current = true
      setBusy(true)
      try {
        await navigator.locks.request('tabtidy-bookmark-edit', work)
        if (success) notify(success)
        return true
      } catch (error) {
        report(error)
        return false
      } finally {
        editing.current = false
        setBusy(false)
        announce()
        void refresh().catch(report)
      }
    },
    [report, notify, refresh]
  )
  const open = useCallback(
    (item: Bookmark, url = item.url) => {
      if (!canOpen(url)) {
        report(new Error('cannotOpen'))
        return
      }
      const visit = async () => {
        if (extension) await chrome.tabs.create({ url })
        else window.open(url, '_blank', 'noopener,noreferrer')
        await editInfo(db, item, (info) => ({ visits: info.visits + 1 }))
        announce()
      }
      void visit().catch(report)
    },
    [report]
  )
  return {
    prefs,
    store,
    library,
    loaded,
    failed,
    t,
    find,
    compare,
    busy,
    notice,
    setNotice,
    notify,
    report,
    run,
    open,
    change,
    release,
    refresh,
  }
}

export type Workspace = ReturnType<typeof useWorkspace>
const AppContext = createContext<Workspace | undefined>(undefined)
export function useApp() {
  const app = useContext(AppContext)
  if (!app) throw new Error('Missing app provider')
  return app
}

interface EnrichmentProgress {
  done: number
  total: number
  at: number
  failed: boolean
}

function useEnrichmentProgress() {
  const [state, update] = useState<EnrichmentProgress>()
  useEffect(() => {
    if (!extension) return
    let timer: number,
      current = true
    function show(value?: EnrichmentProgress) {
      clearTimeout(timer)
      const remaining = value && value.at + (value.failed ? 9000 : 125000) - Date.now()
      update(remaining && remaining > 0 ? value : undefined)
      if (remaining && remaining > 0) timer = window.setTimeout(() => update(undefined), remaining)
    }
    const listen = (changes: Record<string, chrome.storage.StorageChange>) => {
      if ('enrichment' in changes) {
        current = false
        show(changes.enrichment.newValue as EnrichmentProgress | undefined)
      }
    }
    chrome.storage.session.onChanged.addListener(listen)
    void chrome.storage.session.get('enrichment').then((row) => {
      if (current) show(row.enrichment as EnrichmentProgress | undefined)
    })
    return () => {
      current = false
      clearTimeout(timer)
      chrome.storage.session.onChanged.removeListener(listen)
    }
  }, [])
  return state
}

export function Provider({ children }: { children: ReactNode }) {
  const app = useWorkspace()
  const progress = useEnrichmentProgress()
  const { notice, setNotice, loaded, failed, t } = app
  return (
    <AppContext.Provider value={app}>
      {loaded ? (
        children
      ) : failed ? (
        <div className="startup" role="alert">
          {t('failure')}
          <button onClick={() => location.reload()}>{t('retry')}</button>
        </div>
      ) : (
        <div className="startup" role="status">
          {t('loading')}
        </div>
      )}
      {(notice || progress) && (
        <div className="toast glass" role={notice?.error ? 'alert' : 'status'} data-error={notice?.error}>
          <div>
            {notice?.message}
            {progress && (
              <div className="enrichment-progress">
                {t(progress.failed ? 'autoFailed' : 'autoProgress', progress.done, progress.total)}
              </div>
            )}
          </div>
          {notice?.action && (
            <button
              className="text-btn"
              onClick={() => {
                setNotice(undefined)
                notice.action?.click()
              }}
            >
              {notice.action.text}
            </button>
          )}
          {notice && (
            <button className="icon" aria-label={t('close')} onClick={() => setNotice(undefined)}>
              <X />
            </button>
          )}
        </div>
      )}
    </AppContext.Provider>
  )
}
