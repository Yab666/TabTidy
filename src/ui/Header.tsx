import { ArrowDownToLine, ExternalLink, Info, PanelLeftOpen, Search, X } from 'lucide-react'
import { createContext, useContext, type ReactNode } from 'react'
import { extension } from '../data/bookmarks'
import { IconButton } from './controls'
import { useApp } from './state'

export const ShellContext = createContext<{ showRail?: () => void; search: () => void }>({ search: () => {} })

export function ReleaseBanner({ persistent = false }: { persistent?: boolean }) {
  const { release, prefs, change, t } = useApp()
  if (!release || release.status !== 'new' || release.repo !== prefs.repo) return null
  const key = release.repo + '/' + release.tag
  if (!persistent && prefs.dismissed === key) return null
  return (
    <div className="release-bar glass" role="status">
      <div>
        <strong>{t(persistent && release.summary ? 'releaseNotes' : 'new', release.tag!)}</strong>
        {release.published && (
          <time dateTime={release.published}>
            {new Date(release.published).toLocaleDateString(prefs.locale)}
          </time>
        )}
        {release.summary && <p>{release.summary}</p>}
      </div>
      {release.zip && (
        <a className="btn primary" href={release.zip} target="_blank" rel="noreferrer">
          <ArrowDownToLine />
          {t('latest')}
        </a>
      )}
      <a className="btn" href={release.url} target="_blank" rel="noreferrer">
        <ExternalLink />
        {t('release')}
      </a>
      {!persistent && (
        <IconButton icon={X} label={t('dismiss')} onClick={() => void change({ dismissed: key })} />
      )}
    </div>
  )
}

export function Header({
  title,
  children,
  about = false,
}: {
  title: string
  children?: ReactNode
  about?: boolean
}) {
  const { t } = useApp()
  const { showRail, search } = useContext(ShellContext)
  return (
    <>
      <header className="top">
        <div className="headline">
          {showRail && <IconButton label={t('showRail')} icon={PanelLeftOpen} onClick={showRail} />}
          <h1 className="truncate" title={title}>
            {title}
          </h1>
        </div>
        <button className="top-search glass" aria-label={t('search')} onClick={search}>
          <Search />
          <span className="truncate">{t('search')}</span>
          <kbd>Alt + K</kbd>
        </button>
        <div className="top-actions">{children}</div>
      </header>
      {!extension && (
        <div className="preview-hint">
          <Info />
          <strong>{t('preview')}</strong>
          <span>{t('previewDetail')}</span>
        </div>
      )}
      {!about && <ReleaseBanner />}
    </>
  )
}
