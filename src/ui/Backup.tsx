import { ArrowDownToLine, Cloud, CloudDownload, Import, UploadCloud } from 'lucide-react'
import { useRef, useState } from 'react'
import { download, upload, type Cloud as CloudConfig } from '../backup/cloud'
import { backupNodes, countLinks, exportJson, importJson, type Portable } from '../backup/format'
import { importInto } from '../backup/restore'
import { canOpen } from '../core/urls'
import { database as db } from '../data/database'
import { Confirm, FolderSelect, FormFooter, Modal } from './controls'
import { explain } from './i18n'
import { useApp } from './state'

export function Importer({
  parent,
  close,
  initial,
}: {
  parent: string
  close: () => void
  initial?: Portable[]
}) {
  const { t, run, store, notify } = useApp()
  const [nodes, setNodes] = useState<Portable[] | undefined>(initial)
  const [target, choose] = useState(parent)
  const [error, setError] = useState('')
  const [reading, setReading] = useState(false)
  const count = nodes && countLinks(nodes)
  async function load(file: File) {
    setError('')
    setReading(true)
    setNodes(undefined)
    try {
      const text = (await file.text()).replace(/^\uFEFF/, '')
      const ext = file.name.split('.').pop()?.toLowerCase()
      const value =
        ext === 'json'
          ? importJson(text)
          : ext === 'md'
            ? (await import('../backup/markdown')).importMarkdown(text)
            : (await import('../backup/html')).importHtml(text)
      if (!value.length) throw new Error('badBackup')
      setNodes(value)
    } catch (e) {
      setError(explain(e, t))
    } finally {
      setReading(false)
    }
  }
  return (
    <Modal title={t('import')} close={close}>
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault()
          if (!nodes) return
          void run(async () => {
            const written = await importInto(db, store, target, nodes)
            notify(t('imported', written))
          }).then((ok) => {
            if (ok) close()
            else setError(t('saveFailed'))
          })
        }}
      >
        {!initial && (
          <label>
            HTML / JSON / Markdown
            <input
              name="file"
              type="file"
              accept=".html,.htm,.json,.md"
              disabled={reading}
              onChange={(e) => {
                const file = e.target.files?.[0]
                if (file) void load(file)
              }}
            />
          </label>
        )}
        <label>
          {t('destination')}
          <FolderSelect value={target} onChange={choose} label={t('destination')} />
        </label>
        {nodes && <p role="status">{t('importCount', count ?? 0)}</p>}
        {reading && <p role="status">{t('loading')}</p>}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <FormFooter close={close} action={t('import')} disabled={!nodes?.length || !target || reading} />
      </form>
    </Modal>
  )
}

type Format = 'json' | 'html' | 'md'
export function Backup({ startImport }: { startImport: () => void }) {
  const { t, library, report } = useApp()
  const excluded = library.items.filter((item) => !canOpen(item.url)).length
  async function save(format: Format) {
    try {
      const text =
        format === 'json'
          ? exportJson(library)
          : format === 'html'
            ? (await import('../backup/html')).exportHtml(backupNodes(library))
            : (await import('../backup/markdown')).exportMarkdown(backupNodes(library))
      const types = { json: 'application/json', html: 'text/html', md: 'text/markdown' }
      const link = document.createElement('a')
      link.href = URL.createObjectURL(new Blob([text], { type: types[format] + ';charset=utf-8' }))
      link.download = 'TabTidy-' + new Date().toISOString().slice(0, 10) + '.' + format
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 10000)
    } catch (e) {
      report(e)
    }
  }
  return (
    <>
      <h2>{t('backupTitle')}</h2>
      <p>{t('backupHint')}</p>
      {!!excluded && <p className="inline-note">{t('unsupportedExport', excluded)}</p>}
      <div className="inline-actions">
        <button className="primary" onClick={startImport}>
          <Import />
          {t('import')}
        </button>
        {(['json', 'html', 'md'] as const).map((format) => (
          <button key={format} onClick={() => void save(format)}>
            <ArrowDownToLine />
            {format === 'md' ? 'Markdown' : format.toUpperCase()}
          </button>
        ))}
      </div>
      <CloudSettings />
    </>
  )
}

function CloudSettings() {
  const { t, library } = useApp()
  const [cfg, set] = useState<CloudConfig>({ kind: 'gist', id: '', token: '' })
  const [preview, show] = useState<Portable[]>()
  const [confirm, ask] = useState(false)
  const [status, setStatus] = useState('')
  const [pending, setPending] = useState(false)
  const busy = useRef(false)
  async function sync(write: boolean) {
    if (busy.current) return
    ask(false)
    setPending(true)
    busy.current = true
    setStatus('')
    try {
      if (write) {
        const updated = await upload(cfg, exportJson(library))
        set(updated)
        setStatus(t('cloudSaved') + (updated.kind === 'gist' ? ' · Gist ID ' + updated.id : ''))
      } else show(importJson(await download(cfg)))
    } catch (e) {
      setStatus(explain(e, t))
    } finally {
      setPending(false)
      busy.current = false
    }
  }
  return (
    <section className="cloud-settings">
      <h2>
        <Cloud />
        {t('cloud')}
      </h2>
      <p>{t('cloudHint')}</p>
      <fieldset className="form" disabled={pending}>
        <label>
          {t('provider')}
          <select
            name="cloud"
            value={cfg.kind}
            onChange={(e) => {
              setStatus('')
              set(
                e.target.value === 'gist'
                  ? { kind: 'gist', id: '', token: '' }
                  : { kind: 'webdav', url: '', user: '', password: '' }
              )
            }}
          >
            <option value="gist">GitHub Gist</option>
            <option value="webdav">WebDAV</option>
          </select>
        </label>
        {cfg.kind === 'gist' ? (
          <>
            <label>
              {t('gistId')}
              <input
                type="text"
                autoComplete="off"
                spellCheck={false}
                name="gistId"
                value={cfg.id}
                onChange={(e) => set({ ...cfg, id: e.target.value })}
              />
            </label>
            <label>
              {t('gistToken')}
              <input
                type="password"
                name="gistToken"
                autoComplete="off"
                value={cfg.token}
                onChange={(e) => set({ ...cfg, token: e.target.value })}
              />
            </label>
          </>
        ) : (
          <>
            <label>
              {t('fileUrl')}
              <input
                type="url"
                spellCheck={false}
                autoComplete="off"
                placeholder="https://…/TabTidy.json"
                name="webdav"
                value={cfg.url}
                onChange={(e) => set({ ...cfg, url: e.target.value })}
              />
            </label>
            <label>
              {t('username')}
              <input
                type="text"
                spellCheck={false}
                autoComplete="off"
                name="username"
                value={cfg.user}
                onChange={(e) => set({ ...cfg, user: e.target.value })}
              />
            </label>
            <label>
              {t('password')}
              <input
                type="password"
                name="app-password"
                autoComplete="off"
                value={cfg.password}
                onChange={(e) => set({ ...cfg, password: e.target.value })}
              />
            </label>
          </>
        )}
        <div className="inline-actions">
          <button onClick={() => ask(true)}>
            <UploadCloud />
            {t('upload')}
          </button>
          <button onClick={() => void sync(false)}>
            <CloudDownload />
            {t('download')}
          </button>
        </div>
      </fieldset>
      <p role="status">{pending ? t('working') : status}</p>
      {confirm && (
        <Confirm
          title={t('cloudAsk')}
          detail={t('cloudHint')}
          accept={() => void sync(true)}
          close={() => ask(false)}
        />
      )}
      {preview && <Importer parent={library.defaultFolder} initial={preview} close={() => show(undefined)} />}
    </section>
  )
}
