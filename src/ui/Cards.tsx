import {
  ArrowUpRight,
  BookOpen,
  ChevronRight,
  Folder,
  PenLine,
  Pin,
  PinOff,
  Quote,
  Trash2,
} from 'lucide-react'
import type { Bookmark } from '../core/tree'
import { canOpen } from '../core/urls'
import { database as db } from '../data/database'
import { editInfo } from '../data/library'
import { useEditor } from './Editor'
import { dragKey } from './Sidebar'
import { domain, IconButton, SiteIcon, tint } from './controls'
import { libraryPath } from './routes'
import { useApp } from './state'

export function Pinned({ items }: { items: Bookmark[] }) {
  const { open, t } = useApp()
  if (!items.length) return null
  return (
    <section className="pinned">
      <h2>{t('pinned')}</h2>
      <div className="dock">
        {items.map((item) => (
          <button
            className="dock-item"
            key={item.id}
            title={item.title + '\n' + item.url}
            onClick={() => open(item)}
          >
            <SiteIcon url={item.url} size={55} />
            <span className="truncate">{item.title || domain(item.url)}</span>
          </button>
        ))}
      </div>
    </section>
  )
}

export function Card({
  item,
  selected,
  choose,
  multi,
  folder = '',
  compact = false,
}: {
  item: Bookmark
  selected?: boolean
  choose?: (id: string) => void
  multi?: string[]
  folder?: string
  compact?: boolean
}) {
  const { t, run, open, prefs } = useApp()
  const show = useEditor()
  const { info, url, id, readOnly } = item
  const title = item.title || domain(url)
  const list = compact || prefs.layout === 'list'
  const summary = info.summary || info.page?.description
  const details = () => show({ kind: 'details', item })
  const pin = () => void run(() => editInfo(db, item, (before) => ({ pinned: !before.pinned })))
  return (
    <article
      className={'bookmark glass ' + (list ? 'row' : 'card')}
      data-bookmark={id}
      data-selected={!!selected}
      draggable={!!choose && !readOnly}
      onDragStart={(e) => {
        e.dataTransfer.setData(dragKey, selected && multi ? multi.join(',') : id)
        e.dataTransfer.effectAllowed = 'move'
      }}
    >
      <div className="item-site">
        <SiteIcon url={url} size={list ? 32 : 44} />
        {choose && (
          <label className="choose" title={t('choose')}>
            <input
              type="checkbox"
              name="selected"
              aria-label={t('choose') + ' ' + title}
              checked={!!selected}
              onChange={() => choose(id)}
            />
          </label>
        )}
      </div>
      <div className="item-name">
        <a
          href={canOpen(url) ? url : undefined}
          target="_blank"
          rel="noopener noreferrer"
          title={title + '\n' + url}
          onClick={(e) => {
            if (e.button === 0 && !e.ctrlKey && !e.metaKey) {
              e.preventDefault()
              open(item)
            }
          }}
          draggable={false}
          className="truncate"
        >
          {title}
        </a>
        <span className="truncate domain">{domain(url)}</span>
      </div>
      {!list && summary && <p className="item-summary">{summary}</p>}
      {info.tags.length > 0 && (
        <div className="tags">
          {info.tags.slice(0, list ? 2 : 3).map((tag) => (
            <a key={tag} href={libraryPath(folder, tag)} className={'tag truncate ' + tint(tag)} title={tag}>
              {tag}
            </a>
          ))}
          {info.tags.length > (list ? 2 : 3) && (
            <button className="tag rest" onClick={details}>
              +{info.tags.length - (list ? 2 : 3)}
            </button>
          )}
        </div>
      )}
      <div className="item-footer">
        <button className="folder-path" onClick={details} title={item.path.join(' / ')}>
          <Folder />
          <span className="truncate">{item.path.at(-1)}</span>
        </button>
        {!!info.excerpts.length && (
          <button className="excerpt-count" onClick={details} title={t('excerpts', info.excerpts.length)}>
            <Quote />
            {info.excerpts.length}
          </button>
        )}
        {info.page?.text && (
          <IconButton label={t('read')} icon={BookOpen} onClick={() => show({ kind: 'read', item })} />
        )}
        <IconButton label={t('details') + ' ' + title} icon={ChevronRight} onClick={details} />
      </div>
      {info.pinned && <Pin className="pin-mark" aria-label={t('pinned')} />}
      <div className="item-actions">
        <IconButton icon={ArrowUpRight} label={t('open') + ' ' + title} onClick={() => open(item)} />
        <IconButton
          icon={info.pinned ? PinOff : Pin}
          label={t(info.pinned ? 'unpin' : 'pin') + ' ' + title}
          onClick={pin}
        />
        <IconButton
          icon={PenLine}
          label={t('edit') + ' ' + title}
          onClick={() => show({ kind: 'bookmark', item, parent: item.parentId })}
        />
        {!readOnly && (
          <IconButton
            icon={Trash2}
            className="danger-text"
            label={t('remove') + ' ' + title}
            onClick={() => show({ kind: 'remove', target: item })}
          />
        )}
      </div>
    </article>
  )
}
