import { BookOpen, ExternalLink, FileText, PenLine, Pin, Trash2 } from 'lucide-react'
import { createContext, useContext, useEffect, useState, type FormEvent, type ReactNode } from 'react'
import type { Bookmark, Excerpt, Folder } from '../core/tree'
import { canOpen, normalized, textFragment } from '../core/urls'
import { extension } from '../data/bookmarks'
import { cleanup, unchanged } from '../data/cleanup'
import { database as db } from '../data/database'
import { editInfo, readLibrary } from '../data/library'
import { saveSnapshot } from '../data/snapshots'
import { enrichLater } from '../platform/actions'
import { Confirm, FolderSelect, FormFooter, IconButton, Modal, SiteIcon, domain, tint } from './controls'
import { useApp } from './state'

export type EditorState =
  | { kind: 'bookmark'; item?: Bookmark; parent: string }
  | { kind: 'folder'; folder?: Folder; parent: string }
  | { kind: 'remove'; target: Bookmark | Folder }
  | { kind: 'details' | 'read'; item: Bookmark; direct?: boolean }

type Show = (state?: EditorState) => void
const EditorContext = createContext<Show | undefined>(undefined)
export function useEditor() {
  const editor = useContext(EditorContext)
  if (!editor) throw new Error('Missing editor provider')
  return editor
}

export function EditorProvider({ children }: { children: ReactNode }) {
  const [editor, setEditor] = useState<EditorState>()
  const { library, store, run, t } = useApp()
  const close = () => setEditor(undefined)
  useEffect(() => {
    const id = new URLSearchParams(location.hash.split('?')[1]).get('read')
    if (!id) return
    const item = library.items.find((row) => row.id === id)
    if (item?.info.page) setEditor({ kind: 'read', item, direct: true })
    history.replaceState(null, '', '#library')
  }, [library])
  function remove(target: Bookmark | Folder) {
    void run(async () => {
      if ('url' in target) await cleanup(db, store, 'remove', [target])
      else {
        const lib = await readLibrary(db, store)
        const folder = lib.folders.find((f) => f.id === target.id)
        if (
          !folder ||
          folder.readOnly ||
          folder.system ||
          folder.count !== target.count ||
          folder.title !== target.title
        ) {
          throw new Error('conflict')
        }
        await saveSnapshot(db, lib, 'remove')
        await store.remove(folder.id, true)
      }
    }, t('deleted')).then((ok) => {
      if (ok) close()
    })
  }
  const current =
    editor && (editor.kind === 'details' || editor.kind === 'read')
      ? library.items.find((row) => row.id === editor.item.id)
      : undefined
  return (
    <EditorContext.Provider value={setEditor}>
      {children}
      {editor?.kind === 'bookmark' && (
        <BookmarkForm item={editor.item} parent={editor.parent} close={close} />
      )}
      {editor?.kind === 'folder' && (
        <FolderForm folder={editor.folder} parent={editor.parent} close={close} />
      )}
      {editor?.kind === 'remove' && (
        <Confirm
          title={t('removeAsk', editor.target.title || t('untitled'))}
          detail={
            ('count' in editor.target ? t('removeFolder', editor.target.count) + ' ' : '') +
            t(extension ? 'removeNative' : 'removeLocal')
          }
          danger
          close={close}
          accept={() => remove(editor.target)}
          action={t('remove')}
        />
      )}
      {current && editor?.kind === 'details' && <Details item={current} close={close} />}
      {current && editor?.kind === 'read' && (
        <Reader
          item={current}
          close={editor.direct ? close : () => setEditor({ kind: 'details', item: current })}
        />
      )}
    </EditorContext.Provider>
  )
}

function BookmarkForm({ parent, item, close }: { parent: string; item?: Bookmark; close: () => void }) {
  const { t, store, run, prefs } = useApp()
  const [folder, setFolder] = useState(item?.parentId || parent)
  const [error, setError] = useState('')
  const [url, setUrl] = useState(item?.url ?? '')
  const [title, setTitle] = useState(item?.title ?? '')
  const invalid = !!item && !canOpen(item.url)
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const values = new FormData(e.currentTarget)
    const raw = url.trim()
    const nextUrl = /^[a-z][+a-z0-9.-]*:/i.test(raw) ? raw : 'https://' + raw
    if (!raw || (!canOpen(nextUrl) && nextUrl !== item?.url)) {
      setError(t('invalidUrl'))
      return
    }
    const nextTitle = title.trim() || domain(nextUrl)
    const tags = [
      ...new Set(
        String(values.get('tags') ?? '')
          .split(/[,，、]/)
          .map((v) => v.trim())
          .filter(Boolean)
      ),
    ]
    const info = {
      tags,
      summary: String(values.get('summary') ?? '').trim(),
      note: String(values.get('note') ?? '').trim(),
    }
    void run(async () => {
      if (item && !item.readOnly) {
        const live = await readLibrary(db, store)
        if (
          !unchanged(
            item,
            live.items.find((b) => b.id === item.id)
          )
        )
          throw new Error('conflict')
      }
      const result = !item
        ? await store.create({ parentId: folder, title: nextTitle, url: nextUrl })
        : item.readOnly
          ? item
          : await store.update(item.id, { title: nextTitle, ...(nextUrl !== item.url && { url: nextUrl }) })
      if (item && !item.readOnly && folder !== item.parentId) await store.move(item.id, folder)
      const ref = { id: result.id, url: result.url! }
      const changedUrl = item && normalized(item.url) !== normalized(ref.url)
      await editInfo(db, ref, changedUrl ? { ...info, pinned: item.info.pinned } : info)
      if (!item && prefs.autoEnrich) enrichLater([ref])
    }, t('saved')).then((ok) => {
      if (ok) close()
      else setError(t('conflict'))
    })
  }
  return (
    <Modal title={t(item ? 'edit' : 'add')} close={close}>
      <form className="form" onSubmit={submit}>
        <label>
          {t('url')}
          <input
            data-initial
            type="text"
            inputMode="url"
            name="url"
            autoComplete="off"
            spellCheck={false}
            required
            placeholder="https://example.com/…"
            readOnly={item?.readOnly || invalid}
            value={url}
            onChange={(e) => setUrl(e.target.value)}
          />
        </label>
        <label>
          {t('title')}
          <input
            name="title"
            autoComplete="off"
            readOnly={item?.readOnly}
            placeholder={url ? domain(url) : t('title')}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>
        {item?.readOnly ? (
          <p>{t('readOnly')}</p>
        ) : (
          <label>
            {t('destination')}
            <FolderSelect value={folder} onChange={setFolder} label={t('destination')} />
          </label>
        )}
        <label>
          {t('tags')}
          <input
            name="tags"
            autoComplete="off"
            defaultValue={item?.info.tags.join(', ')}
            placeholder={t('tagHint')}
          />
        </label>
        <label>
          {t('summary')}
          <input name="summary" autoComplete="off" defaultValue={item?.info.summary} />
        </label>
        <label>
          {t('note')}
          <textarea name="note" rows={3} defaultValue={item?.info.note} />
        </label>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <FormFooter close={close} disabled={!folder} />
      </form>
    </Modal>
  )
}

function FolderForm({ parent, folder, close }: { parent: string; folder?: Folder; close: () => void }) {
  const { store, run, t } = useApp()
  const [value, setValue] = useState(folder?.title ?? '')
  const [target, setTarget] = useState(parent)
  const [error, setError] = useState('')
  return (
    <Modal title={t(folder ? 'rename' : 'addFolder')} close={close}>
      <form
        className="form"
        onSubmit={(event) => {
          event.preventDefault()
          void run(async () => {
            const title = value.trim()
            if (folder) await store.update(folder.id, { title })
            else await store.create({ title, parentId: target })
          }, t('saved')).then((ok) => {
            if (ok) close()
            else setError(t('saveFailed'))
          })
        }}
      >
        <label>
          {t('folderName')}
          <input
            data-initial
            autoComplete="off"
            name="folderName"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            required
          />
        </label>
        {!folder && (
          <label>
            {t('destination')}
            <FolderSelect value={target} onChange={setTarget} label={t('destination')} />
          </label>
        )}
        {error && (
          <div role="alert" className="error">
            {error}
          </div>
        )}
        <FormFooter close={close} disabled={!value.trim() || !target} />
      </form>
    </Modal>
  )
}

function Details({ item, close }: { item: Bookmark; close: () => void }) {
  const { t, run, open } = useApp()
  const show = useEditor()
  const { info } = item
  const [quote, setQuote] = useState<Excerpt>()
  return (
    <Modal title={t('details')} className="details" close={close}>
      <div className="page-head">
        <SiteIcon url={item.url} size={46} />
        <div>
          <h3>{item.title || t('untitled')}</h3>
          <p>{item.url}</p>
        </div>
      </div>
      <p>
        {item.path.join(' / ')} · {t('visits', info.visits)}
      </p>
      {!!info.tags.length && (
        <div className="tags">
          {info.tags.map((tag) => (
            <span key={tag} className={'tag ' + tint(tag)}>
              {tag}
            </span>
          ))}
        </div>
      )}
      {(info.summary || info.page?.description) && <p>{info.summary || info.page?.description}</p>}
      {info.note && (
        <section>
          <h3>{t('note')}</h3>
          <p className="prose">{info.note}</p>
        </section>
      )}
      {!!info.keywords.length && (
        <p>
          {t('keywords')} · {info.keywords.join(' / ')}
        </p>
      )}
      {info.page?.text ? (
        <button className="row-link" onClick={() => show({ kind: 'read', item })}>
          <BookOpen />
          {t(info.page.source === 'dom' ? 'captured' : 'publicPage')}
        </button>
      ) : (
        <p className="inline-note">
          <FileText />
          {t('missing')}
        </p>
      )}
      {info.excerpts.length > 0 && (
        <section>
          <h3>{t('excerpt')}</h3>
          {info.excerpts.map((q, i) => (
            <div key={q.created + ':' + i} className="excerpt-entry">
              <button
                className="quote"
                title={t('jump')}
                onClick={() => open(item, textFragment(item.url, q.text))}
              >
                <span>{q.text}</span>
                <ExternalLink />
              </button>
              <IconButton label={t('remove')} icon={Trash2} onClick={() => setQuote(q)} />
            </div>
          ))}
        </section>
      )}
      <footer className="actions">
        <IconButton
          label={t(info.pinned ? 'unpin' : 'pin')}
          icon={Pin}
          aria-pressed={info.pinned}
          onClick={() => void run(() => editInfo(db, item, (old) => ({ pinned: !old.pinned })))}
        />
        <button onClick={() => show({ kind: 'bookmark', item, parent: item.parentId })}>
          <PenLine />
          {t('edit')}
        </button>
        <button className="primary" onClick={() => open(item)}>
          <ExternalLink />
          {t('open')}
        </button>
      </footer>
      {quote !== undefined && (
        <Confirm
          title={t('removeQuote')}
          danger
          close={() => setQuote(undefined)}
          accept={() => {
            void run(() =>
              editInfo(db, item, (old) => ({
                excerpts: old.excerpts.filter((v) => v.created !== quote.created || v.text !== quote.text),
              }))
            )
            setQuote(undefined)
          }}
        />
      )}
    </Modal>
  )
}

function Reader({ item, close }: { item: Bookmark; close: () => void }) {
  const { t, prefs, open } = useApp()
  const page = item.info.page
  if (!page) return null
  return (
    <Modal title={t(page.source === 'dom' ? 'captured' : 'publicPage')} className="reader" close={close}>
      <article>
        <h2>{page.title || item.title}</h2>
        <div className="subtle">
          {domain(item.url)} · {t('capturedAt', new Date(page.capturedAt).toLocaleString(prefs.locale))}
        </div>
        <p className="prose">{page.text}</p>
        <button onClick={() => open(item)}>
          <ExternalLink />
          {t('open')}
        </button>
      </article>
    </Modal>
  )
}
