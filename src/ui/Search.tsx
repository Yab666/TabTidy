import { ArrowUpRight, CornerDownLeft, MessageCircleMore, Search, X } from 'lucide-react'
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { useHits } from './useSearch'
import { keywords, type Hit } from '../core/search'
import { textFragment } from '../core/urls'
import { IconButton, Modal, SiteIcon, domain } from './controls'
import { useApp } from './state'

export function Highlight({ value, query }: { value: string; query: string }) {
  const needle = query.trim().toLowerCase()
  if (!needle) return value
  const lower = value.toLowerCase()
  const term = lower.includes(needle) ? needle : keywords(needle).find((part) => lower.includes(part))
  if (!term) return value
  const start = lower.indexOf(term)
  return (
    <span className="matched-text">
      <span className="match-before truncate">
        <bdi>{value.slice(0, start).replace(/\s$/, '\u00a0')}</bdi>
      </span>
      <mark className="truncate">{value.slice(start, start + term.length)}</mark>
      <span className="match-after truncate">
        {value.slice(start + term.length).replace(/^\s/, '\u00a0')}
      </span>
    </span>
  )
}

export function SearchHits({
  hits,
  query,
  active = -1,
  close,
  listId,
  pending,
}: {
  hits: Hit[]
  query: string
  active?: number
  close?: () => void
  listId?: string
  pending?: boolean
}) {
  const { t, open } = useApp()
  return (
    <div className="hits" id={listId} aria-busy={!!pending}>
      {hits.map(({ bookmark: b, source, snippet, excerpt }, index) => {
        const title = b.title || domain(b.url)
        return (
          <button
            key={b.id}
            className="hit"
            data-active={active === index}
            id={listId ? listId + '-' + index : undefined}
            onClick={() => {
              open(b, excerpt ? textFragment(b.url, excerpt.text) : b.url)
              close?.()
            }}
          >
            <SiteIcon url={b.url} size={34} />
            <span className="hit-body">
              <strong className="truncate">
                <Highlight value={title} query={query} />
              </strong>
              {source && source !== 'title' && snippet ? (
                <span className="hit-source">
                  <b>{t(source)}</b> · <Highlight value={snippet} query={query} />
                </span>
              ) : (
                <span className="truncate">{domain(b.url) + ' · ' + b.path.join(' / ')}</span>
              )}
            </span>
            <ArrowUpRight />
          </button>
        )
      })}
      {!hits.length && <p role="status">{t(pending ? 'loading' : 'noMatch')}</p>}
    </div>
  )
}

export function queryKey(e: KeyboardEvent<HTMLInputElement>) {
  return !e.nativeEvent.isComposing && e.keyCode !== 229 && !e.repeat
}

export function Spotlight({
  initial,
  onAsk,
  close,
}: {
  initial: string
  onAsk: (q: string) => void
  close: () => void
}) {
  const { t, find, open } = useApp()
  const [query, setQuery] = useState(initial)
  const [index, setIndex] = useState(-1)
  const { hits, pending } = useHits(find, query, 16)
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const question =
    /[?？]|怎么|如何|哪些|什么|在哪|帮我|找一下|\b(how|what|where|why|which|find|show me)\b/i.test(query)
  const ask = () => {
    close()
    onAsk(query.trim())
  }
  const active = index >= 0 ? Math.min(index, hits.length - 1) : question ? -1 : 0
  useEffect(() => {
    if (active >= 0) document.getElementById(id + '-' + active)?.scrollIntoView({ block: 'nearest' })
  }, [active, id, hits])
  function keydown(e: KeyboardEvent<HTMLInputElement>) {
    if (!queryKey(e)) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      setIndex(Math.max(0, Math.min(hits.length - 1, active + (e.key === 'ArrowDown' ? 1 : -1))))
    }
    if (e.key === 'Enter') {
      e.preventDefault()
      if (pending && !(e.ctrlKey || e.metaKey || question)) return
      if (query.trim() && (e.ctrlKey || e.metaKey || active < 0 || !hits.length)) {
        ask()
        return
      }
      const hit = hits[active]
      if (hit) {
        open(hit.bookmark, hit.excerpt ? textFragment(hit.bookmark.url, hit.excerpt.text) : hit.bookmark.url)
        close()
      }
    }
  }
  return (
    <Modal close={close} title={t('search')} className="spotlight" hideClose>
      <div className="spot-input">
        <Search />
        <input
          ref={input}
          data-initial
          name="query"
          autoComplete="off"
          spellCheck={false}
          value={query}
          aria-label={t('search')}
          aria-controls={id}
          placeholder={t('search')}
          onKeyDown={keydown}
          onChange={(e) => {
            setQuery(e.target.value)
            setIndex(-1)
          }}
        />
        {query && (
          <IconButton
            label={t('clear')}
            icon={X}
            onClick={() => {
              setQuery('')
              input.current?.focus()
            }}
          />
        )}
        <button className="esc" aria-label={t('close')} onClick={close}>
          Esc
        </button>
      </div>
      <SearchHits hits={hits} pending={pending} query={query} active={active} listId={id} close={close} />
      {query.trim() && (
        <button className="ask-row" data-active={active === -1} onClick={ask}>
          <MessageCircleMore />
          {t('ask')}
          <kbd>
            {active === -1 ? '' : 'Ctrl '}
            <CornerDownLeft />
          </kbd>
        </button>
      )}
    </Modal>
  )
}
