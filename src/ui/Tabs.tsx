import { BookmarkPlus, FolderPlus, RefreshCw } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { pageIdentity } from '../core/urls'
import { extension, type BookmarkStore } from '../data/bookmarks'
import { database as db } from '../data/database'
import { saveTabs } from '../data/save'
import { enrichLater } from '../platform/actions'
import { closeTabs, currentTabs, type TabPage } from '../platform/tabs'
import { FolderSelect, FormFooter, IconButton, Modal, SiteIcon, domain } from './controls'
import { Header } from './Header'
import { useApp } from './state'

export default function Tabs() {
  const { t, library, prefs, store, run, notify, report, busy } = useApp()
  const [tabs, setTabs] = useState<TabPage[]>()
  const [windowId, setWindow] = useState<number>()
  const [onlyCurrent, setOnly] = useState(false)
  const [picked, setPicked] = useState<Set<number>>(new Set())
  const [destination, setDestination] = useState(library.defaultFolder)
  const [packing, pack] = useState(false)
  const [closeAfterSave, setCloseAfterSave] = useState(false)
  const [name, setName] = useState(t('tabFolder'))
  async function refresh() {
    try {
      const [result, current] = await Promise.all([currentTabs(), chrome.windows.getCurrent()])
      setWindow(current.id)
      setTabs(result)
    } catch (e) {
      report(e)
      setTabs([])
    }
  }
  useEffect(() => {
    if (!extension) return
    void refresh()
    let timer: number
    const schedule = () => {
      clearTimeout(timer)
      timer = window.setTimeout(refresh, 100)
    }
    const events = [
      chrome.tabs.onCreated,
      chrome.tabs.onRemoved,
      chrome.tabs.onUpdated,
      chrome.tabs.onMoved,
      chrome.tabs.onAttached,
      chrome.tabs.onDetached,
    ]
    for (const e of events) e.addListener(schedule)
    return () => {
      clearTimeout(timer)
      for (const e of events) e.removeListener(schedule)
    }
  }, [])
  const known = useMemo(() => {
    const urls = new Set<string>()
    for (const item of library.items) {
      try {
        urls.add(pageIdentity(item.url))
      } catch {
        /* Ignore malformed legacy links. */
      }
    }
    return urls
  }, [library])
  const visible = (tabs ?? []).filter((tab) => !onlyCurrent || tab.windowId === windowId)
  const selected = visible.filter((tab) => picked.has(tab.id))
  const packable = selected.length ? selected : visible.filter((tab) => tab.windowId === windowId)
  const all = selected.length === visible.length && selected.length > 0
  const toggle = (id: number) =>
    setPicked((old) => {
      const next = new Set(old)
      if (!next.delete(id)) next.add(id)
      return next
    })
  async function save(pages: TabPage[], folder?: string) {
    const ok = await run(async () => {
      // saveTabs creates bookmarks in tab order. Track each attempt, including failures,
      // so two tabs with the same URL cannot be mistaken for one another.
      let index = 0
      const written = new Map<string, TabPage>()
      const tracked: BookmarkStore = {
        ...store,
        async create(input) {
          const page = input.url ? pages[index++] : undefined
          const created = await store.create(input)
          if (page && page.url === input.url) written.set(created.id, page)
          return created
        },
      }
      const result = await saveTabs(db, closeAfterSave ? tracked : store, pages, destination, folder)
      if (closeAfterSave) {
        const expected = new Map<number, string>()
        for (const { id, url } of result.saved) {
          const page = written.get(id)
          if (page && page.url === url) expected.set(page.id, url)
        }
        await closeTabs([...expected.keys()], expected)
      }
      if (prefs.autoEnrich) enrichLater(result.saved)
      notify(t('tabsDone', result.saved.length, pages.length, result.cached))
    })
    if (ok) {
      setPicked(new Set())
      pack(false)
    }
  }
  const closeOption = (
    <label className="check-line">
      <input type="checkbox" name="closeAfterSave" checked={closeAfterSave} disabled={busy}
        onChange={(e) => setCloseAfterSave(e.target.checked)} />
      {t('closeAfterSave')}
    </label>
  )
  return (
    <>
      <Header title={t('tabs')}>
        {extension && (
          <IconButton
            icon={RefreshCw}
            label={t('refresh')}
            className="secondary"
            onClick={() => void refresh()}
          />
        )}
      </Header>
      <div className="page">
        {!extension ? (
          <p>{t('extensionOnly')}</p>
        ) : (
          <>
            <div className="toolbar">
              <select
                aria-label={t('scope')}
                name="window"
                value={onlyCurrent ? 'current' : 'all'}
                onChange={(e) => {
                  setOnly(e.target.value === 'current')
                  setPicked(new Set())
                }}
              >
                <option value="all">{t('allWindows')}</option>
                <option value="current">{t('thisWindow')}</option>
              </select>
              <FolderSelect value={destination} onChange={setDestination} label={t('destination')} />
              <span className="spacer" />
              <button disabled={busy || !packable.length} onClick={() => pack(true)}>
                <FolderPlus />
                {t('pack')}
              </button>
              <button
                disabled={busy || !selected.length}
                className="primary"
                onClick={() => void save(selected)}
              >
                <BookmarkPlus />
                {t('saveSelected')}
              </button>
            </div>
            {visible.length ? (
              <>
                <div className="tab-options">
                  <label className="check-line">
                    <input
                      type="checkbox"
                      name="select-all"
                      checked={all}
                      onChange={() => setPicked(new Set(all ? [] : visible.map((tab) => tab.id)))}
                    />
                    {t('selectAll')} · {t('selected', selected.length)}
                  </label>
                  {closeOption}
                </div>
                <div className="rows glass">
                  {visible.map((tab) => (
                    <div className="tab-row" key={tab.id}>
                      <label>
                        <input
                          type="checkbox"
                          name="tab"
                          checked={picked.has(tab.id)}
                          onChange={() => toggle(tab.id)}
                        />
                        <SiteIcon url={tab.url} size={30} />
                        <span>
                          <strong className="truncate" title={tab.title}>
                            {tab.title}
                          </strong>
                          <small className="truncate" title={tab.url}>
                            {domain(tab.url)} ·{' '}
                            {tab.windowId === windowId ? t('thisWindow') : t('window', tab.windowId ?? 0)}
                          </small>
                        </span>
                      </label>
                      {known.has(pageIdentity(tab.url)) && <small>{t('inLibrary')}</small>}
                      <IconButton
                        icon={BookmarkPlus}
                        label={t('add') + ' ' + tab.title}
                        disabled={busy}
                        onClick={() => void save([tab])}
                      />
                    </div>
                  ))}
                </div>
              </>
            ) : (
              <p>{t(tabs ? 'noTabs' : 'loading')}</p>
            )}
          </>
        )}
      </div>
      {packing && (
        <Modal title={t('pack')} close={() => pack(false)}>
          <form
            className="form"
            onSubmit={(e) => {
              e.preventDefault()
              void save(packable, name)
            }}
          >
            <p>
              {selected.length ? t('selected', selected.length) : t('thisWindow') + ' · ' + packable.length}
            </p>
            <label>
              {t('folderName')}
              <input
                data-initial
                name="group"
                value={name}
                onChange={(e) => setName(e.target.value)}
                autoComplete="off"
                required
              />
            </label>
            <label>
              {t('destination')}
              <FolderSelect value={destination} onChange={setDestination} label={t('destination')} />
            </label>
            {closeOption}
            <FormFooter close={() => pack(false)} disabled={!name.trim() || !packable.length} />
          </form>
        </Modal>
      )}
    </>
  )
}
