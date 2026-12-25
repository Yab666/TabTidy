import {
  Check,
  CheckCheck,
  FolderOpen,
  FolderPlus,
  Import,
  LayoutGrid,
  List,
  Plus,
  Tag,
  X,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { publicPage } from '../core/health'
import { scope, type Bookmark } from '../core/tree'
import { extension } from '../data/bookmarks'
import { openGroup } from '../platform/tabs'
import { SelectionTools, TaskButtons, TaskDialog, type Task } from './BatchTools'
import { Card, Pinned } from './Cards'
import { Confirm, IconButton, Menu, tint } from './controls'
import { useEditor } from './Editor'
import { Header } from './Header'
import { libraryPath, useRoute } from './routes'
import { useApp } from './state'

export function LibraryView({ id, tag, startImport }: { id: string; tag: string; startImport: () => void }) {
  const { library, prefs, change, notify, report, t, busy } = useApp()
  const show = useEditor()
  const folder = library.folders.find((f) => f.id === id)
  const parent = folder && !folder.readOnly ? folder.id : library.defaultFolder
  const [picked, pick] = useState(new Set<string>())
  const [limit, setLimit] = useState(72)
  const [task, setTask] = useState<{ kind: Task; items: Bookmark[] }>()
  const [confirm, setConfirm] = useState(false)
  const [opening, setOpening] = useState(false)
  const scoped = useMemo(() => scope(library, folder?.id), [library, folder])
  const tags = useMemo(() => [...new Set(scoped.flatMap((b) => b.info.tags))], [scoped])
  const { params } = useRoute()
  const defaultSort = folder ? 'default' : 'recent'
  const sort = params.get('sort') || defaultSort
  const filter = params.get('filter') || 'all'
  function path(name: string, by = sort, show = filter) {
    const query = new URLSearchParams()
    if (name) query.set('tag', name)
    if (by !== defaultSort) query.set('sort', by)
    if (show !== 'all') query.set('filter', show)
    return libraryPath(id) + (query.size ? '?' + query : '')
  }
  const coverage = useMemo(() => {
    if (!extension) return
    const uncached = scoped.filter((b) => !b.info.page?.text && publicPage(b.url))
    if (uncached.length) return { uncached, cached: scoped.filter((b) => b.info.page?.text).length }
  }, [scoped])
  const entries = useMemo(() => {
    const rows = scoped.filter((b) =>
      (!tag || b.info.tags.includes(tag)) &&
      (filter !== 'hasExcerpts' || b.info.excerpts.length > 0) &&
      (filter !== 'hasText' || !!b.info.page?.text)
    )
    if (sort !== 'default') rows.sort((a, b) =>
      (sort === 'visits' && b.info.visits - a.info.visits) || (b.dateAdded ?? 0) - (a.dateAdded ?? 0)
    )
    return rows
  }, [tag, scoped, filter, sort])
  const selected = entries.filter((b) => picked.has(b.id))
  const target = selected.length ? selected : entries
  const choose = (kind: Task) => setTask({ kind, items: target })
  const selectedIds = selected.map((b) => b.id)
  const toggle = (key: string) =>
    pick((old) => {
      const next = new Set(old)
      if (!next.delete(key)) next.add(key)
      return next
    })
  const add = () => show({ kind: 'bookmark', parent })
  const layout = (
    <div className="segmented layout" role="group" aria-label={t('view')}>
      {(['cards', 'list'] as const).map((value) => (
        <IconButton
          key={value}
          icon={value === 'list' ? List : LayoutGrid}
          label={t(value)}
          aria-pressed={prefs.layout === value}
          onClick={() => void change({ layout: value })}
        />
      ))}
    </div>
  )
  async function openAll() {
    if (!folder || opening) return
    setOpening(true)
    setConfirm(false)
    try {
      notify(t('opened', await openGroup(folder.title, scoped), scoped.length))
    } catch (e) {
      report(e)
    } finally {
      setOpening(false)
    }
  }
  const group = !!folder && extension
  return (
    <>
      <Header title={folder ? folder.title || t('untitled') : t('library')}>
        {group ? (
          <button
            className="secondary open-group"
            title={t('groupOpen')}
            aria-label={t('groupOpen')}
            disabled={!scoped.length || opening}
            onClick={() => (scoped.length > 20 ? setConfirm(true) : void openAll())}
          >
            <FolderOpen />
            <span>{t('groupOpen')}</span>
          </button>
        ) : (
          layout
        )}
        <button
          className="primary add"
          aria-label={t('add')}
          title={t('add')}
          disabled={!parent || busy}
          onClick={add}
        >
          <Plus />
          <span>{t('add')}</span>
        </button>
        <Menu label={t('more')} className="secondary">
          <button onClick={() => show({ kind: 'folder', parent })}>
            <FolderPlus />
            {t('addFolder')}
          </button>
          <button onClick={startImport}>
            <Import />
            {t('import')}
          </button>
          <button
            disabled={!entries.length}
            onClick={() => pick(new Set(selected.length === entries.length ? [] : entries.map((b) => b.id)))}
          >
            <CheckCheck />
            {t(selected.length && selected.length === entries.length ? 'deselect' : 'selectAll')}
          </button>
          <TaskButtons choose={choose} disabled={!target.length} />
        </Menu>
      </Header>
      <div className="page library">
        {!folder && !tag && filter === 'all' && <Pinned items={scoped.filter((b) => b.info.pinned)} />}
        {!scoped.length && !tag ? (
          <div className="empty">
            <h2>{t('empty')}</h2>
            <p>{t(folder ? 'emptyFolder' : 'emptyAction')}</p>
            <div className="inline-actions">
              <button onClick={add}>
                <Plus />
                {t('add')}
              </button>
              <button onClick={startImport}>
                <Import />
                {t('importHtml')}
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="collection-line">
              <h2 className="qty">{t('total', entries.length)}</h2>
              {tag && (
                <a href={path('')} className={'filter tag ' + tint(tag)}>
                  <span className="truncate">{tag}</span>
                  <X />
                </a>
              )}
              {!tag &&
                tags.slice(0, 4).map((name) => (
                  <a className={'filter tag truncate ' + tint(name)} key={name} href={path(name)}>
                    {name}
                  </a>
                ))}
              {tags.length > 0 && (
                <Menu trigger={Tag} label={t('tags')} className="tag-picker">
                  <a href={path('')}>
                    {!tag && <Check />}
                    {t('all')}
                  </a>
                  {tags.map((name) => (
                    <a key={name} href={path(name)}>
                      {name === tag && <Check />}
                      <span className="truncate">{name}</span>
                    </a>
                  ))}
                </Menu>
              )}
              <div className="collection-controls">
                <select name="filter" aria-label={t('filter')} value={filter} onChange={(e) => {
                  pick(new Set())
                  setLimit(72)
                  location.hash = path(tag, sort, e.target.value)
                }}>
                  <option value="all">{t('all')}</option>
                  <option value="hasExcerpts">{t('hasExcerpts')}</option>
                  <option value="hasText">{t('hasText')}</option>
                </select>
                <select name="sort" aria-label={t('sort')} value={sort}
                  onChange={(e) => { location.hash = path(tag, e.target.value) }}>
                  {folder && <option value="default">{t('defaultSort')}</option>}
                  <option value="recent">{t('recent')}</option>
                  <option value="visits">{t('mostVisited')}</option>
                </select>
                {group && <div className="folder-layout">{layout}</div>}
              </div>
            </div>
            {coverage && !selected.length && (
              <div className="cache-coverage">
                <span>{t('cacheCoverage', coverage.cached, scoped.length)}</span>
                <button className="text-btn" disabled={busy}
                  onClick={() => setTask({ kind: 'capture', items: coverage.uncached })}>
                  {t('captureMissing', coverage.uncached.length)}
                </button>
              </div>
            )}
            <div className={'bookmarks ' + prefs.layout} data-picking={!!selected.length}>
              {entries.slice(0, limit).map((item) => (
                <Card
                  key={item.id}
                  item={item}
                  folder={id}
                  selected={picked.has(item.id)}
                  choose={toggle}
                  multi={selectedIds}
                />
              ))}
            </div>
            {entries.length > limit && (
              <button className="load-more" onClick={() => setLimit((n) => n + 72)}>
                {t('showMore')}
              </button>
            )}
            {!entries.length && <p>{t('noMatch')}</p>}
          </>
        )}
        {!!selected.length && (
          <SelectionTools count={selected.length} clear={() => pick(new Set())} choose={choose} />
        )}
      </div>
      {task && <TaskDialog task={task.kind} items={task.items} close={() => setTask(undefined)} />}
      {confirm && (
        <Confirm
          title={t('groupConfirm', scoped.length)}
          close={() => setConfirm(false)}
          accept={() => void openAll()}
        />
      )}
    </>
  )
}
