import {
  BookMarked,
  ChevronRight,
  ChevronsLeft,
  Folder,
  FolderCheck,
  FolderOpen,
  FolderPlus,
  MessageSquare,
  Monitor,
  PanelRightOpen,
  Pencil,
  Settings2,
  Trash2,
} from 'lucide-react'
import { useMemo, useState, type DragEvent } from 'react'
import { version } from '../core/releases'
import { extension } from '../data/bookmarks'
import { themes } from '../data/preferences'
import { openPanel } from '../platform/actions'
import { IconButton, Menu } from './controls'
import { useEditor } from './Editor'
import { libraryPath, type View } from './routes'
import { useApp } from './state'

export const dragKey = 'application/x-tabtidy-bookmarks'
const links = { assistant: MessageSquare, health: FolderCheck, tabs: Monitor } as const

export function Sidebar({
  view,
  current,
  close,
  navigate,
}: {
  view: View
  current: string
  close: () => void
  navigate: () => void
}) {
  const { library, t, prefs, change, release, report } = useApp()
  const show = useEditor()
  return (
    <aside className="rail glass" aria-label="TabTidy">
      <div className="brand">
        <img alt="" src="./icons/icon.svg" width="38" height="38" />
        <strong translate="no">TabTidy</strong>
        {extension && (
          <IconButton
            icon={PanelRightOpen}
            label={t('panel')}
            onClick={() => void openPanel().catch(report)}
          />
        )}
        <IconButton icon={ChevronsLeft} label={t('hideRail')} onClick={close} />
      </div>
      <nav>
        <div className="nav-home" data-current={view === 'library' && !current}>
          <a
            href="#library"
            onClick={navigate}
            aria-current={view === 'library' && !current ? 'page' : undefined}
          >
            <BookMarked />
            <span>{t('library')}</span>
            <small>{library.items.length}</small>
          </a>
          <IconButton
            label={t('addFolder')}
            icon={FolderPlus}
            onClick={() => show({ kind: 'folder', parent: library.defaultFolder })}
          />
        </div>
        <Tree current={current} navigate={navigate} />
        <div className="nav-tools">
          {(Object.keys(links) as (keyof typeof links)[]).map((key) => {
            const Icon = links[key]
            return (
              <a
                key={key}
                href={'#' + key}
                onClick={navigate}
                aria-current={view === key ? 'page' : undefined}
              >
                <Icon />
                <span>{t(key)}</span>
              </a>
            )
          })}
        </div>
      </nav>
      <footer>
        <div className="theme-picker" role="group" aria-label={t('theme')}>
          {themes.map((theme) => (
            <button
              key={theme}
              data-choice={theme}
              className="theme"
              aria-pressed={prefs.theme === theme}
              onClick={() => void change({ theme })}
            >
              <i />
              {t(theme)}
            </button>
          ))}
        </div>
        <div className="rail-bottom">
          <a href="#settings" onClick={navigate} aria-current={view === 'settings' ? 'page' : undefined}>
            <Settings2 />
            {t('settings')}
          </a>
          <a
            className="version"
            href="#settings/about"
            onClick={navigate}
            aria-label={t('about') + ' v' + version}
            title={t('check')}
          >
            v{version}
            {release?.status === 'new' && <i aria-label={t('new', release.tag!)} className="update-dot" />}
          </a>
        </div>
      </footer>
    </aside>
  )
}

function Tree({ current, navigate }: { current: string; navigate: () => void }) {
  const { library, t, store, run } = useApp()
  const show = useEditor()
  const [hidden, setHidden] = useState<Set<string>>(new Set())
  const [drop, setDrop] = useState('')
  const parents = useMemo(() => new Set(library.folders.map((f) => f.parentId)), [library.folders])
  const toggle = (id: string) =>
    setHidden((previous) => {
      const next = new Set(previous)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  function accept(event: DragEvent, parent: string, title: string) {
    event.preventDefault()
    setDrop('')
    const ids = new Set(event.dataTransfer.getData(dragKey).split(','))
    const movable = library.items.filter((b) => ids.has(b.id) && !b.readOnly && b.parentId !== parent)
    if (!movable.length) return
    void run(
      async () => {
        for (const item of movable) await store.move(item.id, parent)
      },
      t('moved', title)
    )
  }
  return (
    <div className="tree">
      {library.folders.map((folder) => {
        if (folder.ancestors.some((id) => hidden.has(id))) return null
        const { id, title, readOnly } = folder
        const active = current === id
        const expanded = !hidden.has(id)
        const Icon = active ? FolderOpen : Folder
        return (
          <div
            key={id}
            className="tree-row"
            data-current={active}
            data-drop={drop === id}
            style={{ paddingInlineStart: Math.min(60, folder.ancestors.length * 13) + 1 }}
            onDragOver={(event) => {
              if (readOnly || !event.dataTransfer.types.includes(dragKey)) return
              event.preventDefault()
              event.dataTransfer.dropEffect = 'move'
              setDrop(id)
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node)) setDrop('')
            }}
            onDrop={(e) => {
              if (!readOnly) accept(e, id, title)
            }}
          >
            {parents.has(id) ? (
              <IconButton
                icon={ChevronRight}
                className="disclosure"
                aria-expanded={expanded}
                label={t(expanded ? 'collapse' : 'expand') + ' ' + title}
                onClick={() => toggle(id)}
              />
            ) : (
              <span className="disclosure" />
            )}
            <a
              href={libraryPath(id)}
              aria-current={active ? 'page' : undefined}
              title={folder.path.join(' / ')}
              onClick={navigate}
            >
              <Icon className="folder-icon" />
              <span className="truncate">{title || t('untitled')}</span>
              <small>{folder.count}</small>
            </a>
            {!readOnly && (
              <Menu label={t('more') + ' ' + title} className="tree-menu">
                <button onClick={() => show({ kind: 'folder', parent: id })}>
                  <FolderPlus />
                  {t('addFolder')}
                </button>
                {!folder.system && (
                  <>
                    <button onClick={() => show({ kind: 'folder', parent: folder.parentId, folder })}>
                      <Pencil />
                      {t('rename')}
                    </button>
                    <button className="danger-text" onClick={() => show({ kind: 'remove', target: folder })}>
                      <Trash2 />
                      {t('remove')}
                    </button>
                  </>
                )}
              </Menu>
            )}
          </div>
        )
      })}
    </div>
  )
}
