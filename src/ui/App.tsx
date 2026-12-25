import { lazy, Suspense, useLayoutEffect, useRef, useState } from 'react'
import { EditorProvider, useEditor } from './Editor'
import { ShellContext } from './Header'
import { LibraryView } from './Library'
import { useRoute } from './routes'
import { Spotlight } from './Search'
import { Sidebar } from './Sidebar'
import { Provider, useApp } from './state'

const Assistant = lazy(() => import('./Assistant'))
const Health = lazy(() => import('./Health'))
const Tabs = lazy(() => import('./Tabs'))
const Settings = lazy(() => import('./Settings'))
const Importer = lazy(() => import('./Backup').then((m) => ({ default: m.Importer })))

export function App() {
  return (
    <Provider>
      <EditorProvider>
        <Workbench />
      </EditorProvider>
    </Provider>
  )
}

const narrow = window.matchMedia('(max-width: 960px)')
function Workbench() {
  const route = useRoute()
  const edit = useEditor()
  const { t, library, busy } = useApp()
  const [rail, setRail] = useState(!narrow.matches)
  const [spot, setSpot] = useState<string>()
  const [importing, setImport] = useState(false)
  const [seed, setSeed] = useState({ text: '', key: 0 })
  const focus = useRef<HTMLElement>(null)
  const items = useRef(library.items)
  items.current = library.items
  const locationBefore = useRef('#library')
  const startImport = () => setImport(true)
  const hide = () => setRail(false)
  useLayoutEffect(() => {
    function keydown(e: KeyboardEvent) {
      if (e.isComposing || e.repeat || document.querySelector('dialog[open]')) return
      if ((e.altKey || e.ctrlKey || e.metaKey) && !e.shiftKey && e.code === 'KeyK') {
        e.preventDefault()
        setSpot('')
      }
      if (e.key === 'Escape' && narrow.matches) hide()
    }
    function resize() {
      setRail(!narrow.matches)
    }
    function onHash() {
      if (location.hash.startsWith('#spotlight?')) {
        const params = new URLSearchParams(location.hash.split('?')[1])
        history.replaceState(null, '', locationBefore.current)
        window.dispatchEvent(new Event('hashchange'))
        setSpot(params.get('q') ?? '')
      } else if (location.hash.startsWith('#assistant?')) {
        const text = new URLSearchParams(location.hash.slice('#assistant?'.length)).get('q') ?? ''
        setSeed((old) => ({ text, key: old.key + 1 }))
        history.replaceState(null, '', '#assistant')
        window.dispatchEvent(new Event('hashchange'))
      } else {
        setSpot(undefined)
        const id = location.hash.startsWith('#library?')
          ? new URLSearchParams(location.hash.slice('#library?'.length)).get('read')
          : null
        if (id) {
          const item = items.current.find((row) => row.id === id)
          if (item?.info.page) edit({ kind: 'read', item, direct: true })
          history.replaceState(null, '', '#library')
        }
        locationBefore.current = location.hash || '#library'
        if (!location.hash.startsWith('#assistant'))
          setSeed((old) => (old.text ? { text: '', key: old.key } : old))
      }
    }
    onHash()
    window.addEventListener('hashchange', onHash)
    window.addEventListener('keydown', keydown)
    narrow.addEventListener('change', resize)
    return () => {
      window.removeEventListener('hashchange', onHash)
      window.removeEventListener('keydown', keydown)
      narrow.removeEventListener('change', resize)
    }
  }, [])
  const folder = library.folders.find((f) => f.id === route.folder)
  const parent = folder && !folder.readOnly ? folder.id : library.defaultFolder
  const view = route.view
  return (
    <ShellContext.Provider
      value={{ showRail: rail ? undefined : () => setRail(true), search: () => setSpot('') }}
    >
      <div className="workspace">
        <a
          className="skip"
          href="#content"
          onClick={(e) => {
            e.preventDefault()
            focus.current?.focus()
          }}
        >
          {t('skip')}
        </a>
        {rail && (
          <>
            <button className="scrim" aria-label={t('hideRail')} onClick={hide} />
            <Sidebar
              view={view}
              current={folder?.id ?? ''}
              close={hide}
              navigate={() => {
                if (narrow.matches) hide()
              }}
            />
          </>
        )}
        <main id="content" className="work" ref={focus} tabIndex={-1} aria-busy={busy}>
          <Suspense fallback={<p role="status">{t('loading')}</p>}>
            {view === 'library' && (
              <LibraryView
                key={route.folder + '|' + route.tag}
                id={route.folder}
                tag={route.tag}
                startImport={startImport}
              />
            )}
            {view === 'assistant' && <Assistant initial={seed.text} key={seed.key} />}
            {view === 'health' && <Health section={route.section} />}
            {view === 'tabs' && <Tabs />}
            {view === 'settings' && <Settings section={route.section} startImport={startImport} />}
          </Suspense>
        </main>
        {spot !== undefined && (
          <Spotlight
            key={spot}
            initial={spot}
            close={() => setSpot(undefined)}
            onAsk={(text) => {
              setSeed((old) => ({ text, key: old.key + 1 }))
              location.hash = 'assistant'
            }}
          />
        )}
        {importing && (
          <Suspense fallback={null}>
            <Importer parent={parent} close={() => setImport(false)} />
          </Suspense>
        )}
      </div>
    </ShellContext.Provider>
  )
}
