import { Check, MessageSquare, RefreshCw, Star, Tags } from 'lucide-react'
import { useState } from 'react'
import { complete, configured, defaults, models, secureEndpoint, type ModelConfig } from '../ai/client'
import { defaultRepo, version } from '../core/releases'
import { extension } from '../data/bookmarks'
import { database as db } from '../data/database'
import { refreshRelease, themes, type Locale } from '../data/preferences'
import { Backup } from './Backup'
import { Header, ReleaseBanner } from './Header'
import { FolderSelect } from './controls'
import { explain } from './i18n'
import { useApp } from './state'
import { KnowledgeSettings, RecallSettings } from './Knowledge'

const sections = {
  appearance: 'appearance',
  recall: 'recall',
  ai: 'ai',
  mcp: 'mcp',
  data: 'data',
  about: 'about',
} as const

export default function Settings({ section, startImport }: { section: string; startImport: () => void }) {
  const { t } = useApp()
  const available = Object.entries(sections).filter(([key]) => extension || key !== 'recall')
  const active = available.some(([key]) => key === section) ? section : 'appearance'
  return (
    <>
      <Header title={t('settings')} about={active === 'about'} />
      <div className="page settings">
        <nav className="segmented" aria-label={t('settings')}>
          {available.map(([key, label]) => (
            <a key={key} href={'#settings/' + key} aria-current={active === key ? 'page' : undefined}>
              {t(label)}
            </a>
          ))}
        </nav>
        <section className="settings-section">
          {active === 'appearance' && <Appearance />}
          {active === 'recall' && <RecallSettings />}
          {active === 'mcp' && <KnowledgeSettings />}
          {active === 'ai' && <ModelPanel />}
          {active === 'data' && <Backup startImport={startImport} />}
          {active === 'about' && <About />}
        </section>
      </div>
    </>
  )
}

function Appearance() {
  const { t, prefs, change, library } = useApp()
  return (
    <>
      <h2>{t('appearance')}</h2>
      <div className="setting-row">
        <span>{t('theme')}</span>
        <div className="segmented">
          {themes.map((theme) => (
            <button key={theme} aria-pressed={prefs.theme === theme} onClick={() => void change({ theme })}>
              {t(theme)}
            </button>
          ))}
        </div>
      </div>
      <div className="setting-row">
        <span>{t('wallpaper')}</span>
        <div className="segmented">
          {[true, false].map((wallpaper) => (
            <button
              key={String(wallpaper)}
              aria-pressed={prefs.wallpaper === wallpaper}
              onClick={() => void change({ wallpaper })}
            >
              {t(wallpaper ? 'glow' : 'plain')}
            </button>
          ))}
        </div>
      </div>
      <label className="setting-row">
        {t('language')}
        <select
          name="locale"
          value={prefs.locale}
          onChange={(e) => void change({ locale: e.target.value as Locale })}
        >
          <option value="zh-CN" lang="zh-CN">
            简体中文
          </option>
          <option value="en" lang="en">
            English
          </option>
        </select>
      </label>
      {extension && (
        <label className="setting-row">
          {t('excerptFolder')}
          <FolderSelect
            value={prefs.excerptFolder || library.defaultFolder}
            label={t('excerptFolder')}
            onChange={(excerptFolder) => void change({ excerptFolder })}
          />
        </label>
      )}
    </>
  )
}

function ModelPanel() {
  const { t, prefs, change } = useApp()
  const [value, set] = useState(prefs.model)
  const [automation, automate] = useState(prefs.autoEnrich)
  const [options, setOptions] = useState<string[]>([])
  const [pending, setPending] = useState(false)
  const [status, setStatus] = useState('')
  const [error, setError] = useState(false)
  function update(next: ModelConfig) {
    set(next)
    setStatus('')
    setError(false)
  }
  async function command(action: 'test' | 'fetch' | 'save') {
    if (pending) return
    setPending(true)
    setError(false)
    setStatus('')
    try {
      const config = {
        ...value,
        baseUrl: secureEndpoint(value.baseUrl),
        key: value.key.trim(),
        model: value.model.trim(),
      }
      if (action === 'save') {
        if (!(await change({ model: config, autoEnrich: automation && configured(config) })))
          throw new Error('failure')
        setStatus(t('saved'))
      } else if (action === 'test') {
        await complete(config, 'Reply briefly.', 'Reply with OK.')
        setStatus(t('connected'))
      } else {
        const list = await models(config)
        setOptions(list)
        if (!value.model && list.length) set({ ...value, model: list[0] })
        setStatus(t('modelCount', list.length))
      }
    } catch (e) {
      setError(true)
      setStatus(explain(e, t))
    } finally {
      setPending(false)
    }
  }
  return (
    <>
      <h2>{t('ai')}</h2>
      <p>{t('modelHint')}</p>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void command('save')
        }}
      >
        <fieldset disabled={pending} className="form">
          <label>
            {t('provider')}
            <select
              name="provider"
              value={value.kind}
              onChange={(e) => {
                const kind = e.target.value as ModelConfig['kind']
                update(prefs.model.kind === kind ? prefs.model : defaults[kind])
                setOptions([])
                automate(false)
              }}
            >
              <option value="openai">{t('compatible')}</option>
              <option value="ollama">{t('ollama')}</option>
            </select>
          </label>
          <label>
            {t('endpoint')}
            <input
              name="baseUrl"
              type="url"
              value={value.baseUrl}
              autoComplete="off"
              required
              spellCheck={false}
              onChange={(e) => {
                update({ ...value, baseUrl: e.target.value, key: '' })
                setOptions([])
              }}
            />
          </label>
          {value.kind === 'openai' && (
            <label>
              {t('key')}
              <input
                name="apiKey"
                type="password"
                value={value.key}
                autoComplete="off"
                onChange={(e) => update({ ...value, key: e.target.value })}
              />
            </label>
          )}
          <div className="form-line">
            <label>
              {t('model')}
              <input
                name="model"
                list="model-list"
                autoComplete="off"
                value={value.model}
                spellCheck={false}
                placeholder={t('manualModel')}
                onChange={(e) => update({ ...value, model: e.target.value })}
              />
              <datalist id="model-list">
                {options.map((name) => (
                  <option key={name} value={name} />
                ))}
              </datalist>
            </label>
            <button type="button" onClick={() => void command('fetch')}>
              <RefreshCw />
              {t('fetchModels')}
            </button>
          </div>
          {extension && (
            <label className="check-line">
              <input
                type="checkbox"
                name="automatic"
                checked={automation}
                onChange={(e) => automate(e.target.checked)}
              />
              {t('autoEnrich')}
            </label>
          )}
          <div className="inline-actions">
            <button type="submit" className="primary">
              <Check />
              {t('save')}
            </button>
            <button type="button" onClick={() => void command('test')}>
              {t('test')}
            </button>
            <span className={error ? 'error' : 'subtle'} role="status">
              {pending ? t('working') : status}
            </span>
          </div>
        </fieldset>
      </form>
    </>
  )
}

function About() {
  const { prefs, t, change, release } = useApp()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const repository = 'https://github.com/' + defaultRepo
  const current = release?.repo === defaultRepo ? release : undefined
  const status = current
    ? t(current.status, current.tag ?? '')
    : t(extension ? 'repoHint' : 'notChecked')

  async function check() {
    if (pending) return
    setPending(true)
    setError('')
    try {
      // Older installations may still have a custom update source.
      if (prefs.repo !== defaultRepo && !(await change({ repo: defaultRepo, dismissed: undefined }))) return
      await refreshRelease(db, true)
    } catch (e) {
      setError(explain(e, t))
    } finally {
      setPending(false)
    }
  }
  return (
    <>
      <div className="about-card glass">
        <img src="./icons/icon-128.png" alt="" width="48" height="48" />
        <div className="about-info">
          <h2 translate="no">
            TabTidy <span>v{version}</span>
          </h2>
          <div className="about-status" role="status">
            <span className={error ? 'error' : undefined}>{pending ? t('checking') : error || status}</span>
            {current && (
              <small>
                {t('lastCheck', new Date(current.checked).toLocaleString(prefs.locale, {
                  dateStyle: 'medium',
                  timeStyle: 'short',
                }))}
              </small>
            )}
          </div>
        </div>
        <button className="primary" disabled={pending} aria-busy={pending} onClick={() => void check()}>
          <RefreshCw />
          {t('check')}
        </button>
      </div>
      {current?.status === 'new' && (
        <section className="release-info">
          <ReleaseBanner persistent />
        </section>
      )}
      <div className="about-links">
        <a className="btn about-star" href={repository} target="_blank" rel="noreferrer">
          <Star />
          {t('starRepo')}
        </a>
        <a className="text-link" href={repository + '/releases'} target="_blank" rel="noreferrer">
          <Tags />
          {t('releases')}
        </a>
        <a className="text-link" href={repository + '/issues'} target="_blank" rel="noreferrer">
          <MessageSquare />
          {t('issues')}
        </a>
      </div>
    </>
  )
}
