import { Copy, Download, FilePlus2, RefreshCw } from 'lucide-react'
import { useEffect, useState } from 'react'
import { database } from '../data/database'
import {
  bindKnowledgeFile,
  clientConfig,
  exportKnowledge,
  inspectKnowledgeFile,
  knowledgeName,
  supportsAutoSync,
  syncKnowledgeFile,
  unbindKnowledgeFile,
  type SyncStatus,
} from '../data/knowledge'
import { readLibrary } from '../data/library'
import { updatePreferences } from '../data/preferences'
import { useApp } from './state'

export function RecallSettings() {
  const { prefs, t, change, report } = useApp()
  function unmute(site: string) {
    void updatePreferences(database, (value) => ({
      mutedSites: value.mutedSites.filter((s) => s !== site),
    })).catch(report)
  }
  return (
    <>
      <h2>{t('recall')}</h2>
      <label className="setting-row">
        {t('recallToggle')}
        <input
          name="recall"
          type="checkbox"
          checked={prefs.recall}
          onChange={(e) => void change({ recall: e.target.checked, recallUntil: 0 })}
        />
      </label>
      <p>{t('recallHint')}</p>
      {prefs.recallUntil > Date.now() && (
        <div className="setting-row">
          <span>
            {t(
              'recallPaused',
              new Date(prefs.recallUntil).toLocaleTimeString(prefs.locale, {
                hour: '2-digit',
                minute: '2-digit',
              })
            )}
          </span>
          <button onClick={() => void change({ recallUntil: 0 })}>{t('resume')}</button>
        </div>
      )}
      <h3>{t('mutedSites')}</h3>
      {prefs.mutedSites.length === 0 && <p>{t('noMutedSites')}</p>}
      {prefs.mutedSites.map((site) => (
        <div className="setting-row" key={site}>
          <bdi>{site}</bdi>
          <button onClick={() => unmute(site)}>{t('unmute')}</button>
        </div>
      ))}
    </>
  )
}

export function KnowledgeSettings() {
  const { store, library, prefs, t, report, notify } = useApp()
  const [server, setServer] = useState('')
  const [file, setFile] = useState('')
  const [codex, setCodex] = useState(false)
  const [busy, setBusy] = useState(false)
  const [binding, setBinding] = useState<SyncStatus>()
  const supported = supportsAutoSync()
  const bound = binding && binding.status !== 'none'
  const granted = binding?.status === 'granted'
  const config = clientConfig(server, file, codex)
  useEffect(() => {
    if (!supported) return
    let revision = 0
    const check = () => {
      const current = ++revision
      void inspectKnowledgeFile(database).then((status) => {
        if (current === revision) setBinding(status)
      }).catch(report)
    }
    const channel = new BroadcastChannel('tabtidy-changes')
    channel.onmessage = (e) => {
      if (e.data === 'mcp-sync') check()
    }
    window.addEventListener('focus', check)
    check()
    return () => {
      revision++
      channel.close()
      window.removeEventListener('focus', check)
    }
  }, [supported, report])

  async function updateBinding(action: 'bind' | 'sync' | 'unbind') {
    setBusy(true)
    try {
      if (action === 'bind') await bindKnowledgeFile(database, library)
      else if (action === 'unbind') await unbindKnowledgeFile(database)
      else if (!(await syncKnowledgeFile(database, library, true))) report(new Error('mcpPermission'))
    } catch (e) {
      if (!(e instanceof DOMException && e.name === 'AbortError')) report(new Error('mcpWriteFailed'))
    } finally {
      setBusy(false)
    }
  }
  async function save() {
    setBusy(true)
    try {
      const library = await readLibrary(database, store)
      const link = document.createElement('a')
      link.href = URL.createObjectURL(new Blob([exportKnowledge(library)], { type: 'application/json' }))
      link.download = knowledgeName
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 10000)
    } catch (e) {
      report(e)
    } finally {
      setBusy(false)
    }
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(config)
      notify(t('configCopied'))
    } catch {
      report(new Error('copyManually'))
    }
  }
  return (
    <>
      <h2>{t('mcp')}</h2>
      <p>{t('mcpHint')}</p>
      {supported && <p>{t('mcpSyncHint')}</p>}
      {supported && bound && (
        <p className="mcp-status" role="status">
          {granted && binding.updatedAt
            ? t('mcpActive', binding.name ?? '', new Date(binding.updatedAt).toLocaleString(prefs.locale))
            : t('mcpRestoreHint', binding.name ?? '')}
        </p>
      )}
      <div className="inline-actions" aria-busy={busy}>
        {supported && binding && (
          <button className="primary" disabled={busy}
            onClick={() => void updateBinding(bound ? 'sync' : 'bind')}>
            {bound ? <RefreshCw /> : <FilePlus2 />}
            {t(bound ? (granted ? 'mcpSync' : 'mcpRestore') : 'mcpBind')}
          </button>
        )}
        {supported && bound && (
          <button disabled={busy} onClick={() => void updateBinding('unbind')}>{t('mcpUnbind')}</button>
        )}
        <button className={supported ? undefined : 'primary'} onClick={() => void save()} disabled={busy}>
          <Download />
          {t('exportKnowledge')}
        </button>
      </div>
      <section className="mcp-config">
        <h3>{t('mcpClient')}</h3>
        <p>{t('mcpPaths')}</p>
        <div className="form">
          <label>
            {t('serverPath')}
            <input
              name="mcp-server"
              spellCheck={false}
              placeholder="mcp/server.mjs"
              value={server}
              onChange={(e) => setServer(e.target.value)}
            />
          </label>
          <label>
            {t('indexPath')}
            <input
              name="mcp-index"
              spellCheck={false}
              placeholder="~/Downloads/tabtidy-mcp.json"
              value={file}
              onChange={(e) => setFile(e.target.value)}
            />
          </label>
          <div className="inline-actions">
            <div className="segmented">
              <button aria-pressed={!codex} onClick={() => setCodex(false)}>
                Cursor / Claude Code
              </button>
              <button aria-pressed={codex} onClick={() => setCodex(true)}>
                Codex
              </button>
            </div>
            <button onClick={() => void copy()}>
              <Copy />
              {t('copyConfig')}
            </button>
          </div>
          <pre dir="ltr">{config}</pre>
        </div>
      </section>
    </>
  )
}
