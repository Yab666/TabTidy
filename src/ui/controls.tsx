import { Ellipsis, X, type LucideIcon } from 'lucide-react'
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type ReactNode,
} from 'react'
import { extension } from '../data/bookmarks'
import { useApp } from './state'

interface IconProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  label: string
  icon: LucideIcon
}
export function IconButton({ label, icon: Icon, className = '', ...button }: IconProps) {
  return (
    <button type="button" className={'icon ' + className} title={label} aria-label={label} {...button}>
      <Icon aria-hidden />
    </button>
  )
}

export function Modal({
  title,
  children,
  close,
  className = '',
  hideClose = false,
}: {
  title: string
  children: ReactNode
  close: () => void
  className?: string
  hideClose?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const { t } = useApp()
  const id = useId()
  useLayoutEffect(() => {
    const el = ref.current!
    el.showModal()
    const first = el.querySelector<HTMLElement>('[data-initial]')
    first?.focus()
    return () => el.close()
  }, [])
  return (
    <dialog
      ref={ref}
      aria-labelledby={id}
      className={'sheet glass ' + className}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          const rect = e.currentTarget.getBoundingClientRect()
          if (
            e.clientX < rect.left ||
            e.clientX > rect.right ||
            e.clientY < rect.top ||
            e.clientY > rect.bottom
          )
            close()
        }
      }}
    >
      <header className="sheet-head">
        <h2 id={id} className="truncate">
          {title}
        </h2>
        {!hideClose && <IconButton label={t('close')} icon={X} onClick={close} />}
      </header>
      {children}
    </dialog>
  )
}

export function Confirm({
  title,
  detail,
  accept,
  close,
  danger,
  action,
}: {
  title: string
  detail?: string
  accept: () => void
  close: () => void
  danger?: boolean
  action?: string
}) {
  const { t, busy } = useApp()
  return (
    <Modal title={title} close={close} className="confirm">
      {detail && <p>{detail}</p>}
      <footer className="actions">
        <button data-initial onClick={close}>
          {t('cancel')}
        </button>
        <button disabled={busy} className={danger ? 'danger' : 'primary'} onClick={accept}>
          {action ?? t('ok')}
        </button>
      </footer>
    </Modal>
  )
}

export function Menu({
  label,
  children,
  trigger = Ellipsis,
  className = '',
}: {
  label: string
  children: ReactNode
  trigger?: LucideIcon
  className?: string
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [active, setActive] = useState(false)
  const id = useId()
  return (
    <>
      <IconButton
        label={label}
        icon={trigger}
        className={className}
        aria-haspopup="true"
        aria-expanded={active}
        aria-controls={id}
        onClick={(e) => {
          const menu = ref.current!
          if (menu.matches(':popover-open')) {
            menu.hidePopover()
            return
          }
          const anchor = e.currentTarget.getBoundingClientRect()
          menu.showPopover()
          const rect = menu.getBoundingClientRect()
          menu.style.left =
            Math.max(8, Math.min(innerWidth - rect.width - 8, anchor.right - rect.width)) + 'px'
          menu.style.top =
            Math.max(
              8,
              anchor.bottom + rect.height + 12 > innerHeight
                ? anchor.top - rect.height - 5
                : anchor.bottom + 5
            ) + 'px'
          if (e.detail === 0) menu.querySelector('button')?.focus()
        }}
      />
      <div
        ref={ref}
        id={id}
        popover="auto"
        className="menu glass"
        onToggle={(e) => setActive(e.newState === 'open')}
        onClick={(e) => {
          if ((e.target as HTMLElement).closest('button,a')) ref.current?.hidePopover()
        }}
      >
        {children}
      </div>
    </>
  )
}

export function FolderSelect({
  value,
  onChange,
  label,
  scopes = false,
  direct = false,
  id,
}: {
  value: string
  onChange: (value: string) => void
  label: string
  scopes?: boolean
  direct?: boolean
  id?: string
}) {
  const { library, t } = useApp()
  return (
    <select
      value={value}
      id={id}
      name={scopes ? 'scope' : 'folder'}
      aria-label={label}
      onChange={(e) => onChange(e.target.value)}
    >
      {scopes && <option value="">{t('library')}</option>}
      {direct && <option value="@bar">{t('direct')}</option>}
      {library.folders
        .filter((f) => scopes || !f.readOnly)
        .map((f) => (
          <option key={f.id} value={f.id}>
            {f.path.join(' / ')}
          </option>
        ))}
    </select>
  )
}

export function domain(url: string) {
  try {
    const parsed = new URL(url)
    if (parsed.protocol === 'file:') return decodeURIComponent(parsed.pathname.split('/').at(-1) || 'file')
    return parsed.hostname.replace(/^www\./, '') || parsed.protocol.slice(0, -1)
  } catch {
    return url
  }
}

export function tint(value: string) {
  let hash = 0
  for (const c of value) hash = (hash * 31 + c.charCodeAt(0)) | 0
  return 'tint-' + Math.abs(hash % 6)
}

function nativeIcon(pageUrl: string) {
  return chrome.runtime.getURL('/_favicon/?pageUrl=' + encodeURIComponent(pageUrl) + '&size=64')
}
// Chromium returns a generic icon with HTTP 200 on a cache miss. Compare only
// extension-local bytes. No URL is sent to an external favicon service.
async function iconBytes(url: string) {
  const result = await fetch(nativeIcon(url))
  return new Uint8Array(await result.arrayBuffer())
}
class IconCache extends EventTarget {
  private missing?: Promise<Uint8Array>
  private values = new Map<string, Promise<string>>()
  constructor() {
    super()
    if (extension)
      chrome.tabs.onUpdated.addListener((_id, change, tab) => {
        if (!change.favIconUrl || !tab.url) return
        this.values.delete(tab.url)
        this.dispatchEvent(new Event(tab.url))
      })
  }
  get(url: string) {
    const cached = this.values.get(url)
    if (cached) return cached
    if (this.values.size >= 300) this.values.delete(this.values.keys().next().value!)
    const result = Promise.all([(this.missing ??= iconBytes('https://tabtidy.invalid/')), iconBytes(url)])
      .then(([empty, icon]) =>
        icon.length && (empty.length !== icon.length || icon.some((b, i) => b !== empty[i]))
          ? nativeIcon(url)
          : ''
      )
      .catch(() => '')
    this.values.set(url, result)
    return result
  }
}
const icons = new IconCache()
export function SiteIcon({ url, size = 36 }: { url: string; size?: number }) {
  const [source, setSource] = useState('')
  const host = domain(url)
  useEffect(() => {
    setSource('')
    if (!extension || !/^https?:/i.test(url)) return
    let revision = 0
    const refresh = () => {
      const current = ++revision
      void icons.get(url).then((icon) => {
        if (current === revision) setSource(icon)
      })
    }
    icons.addEventListener(url, refresh)
    refresh()
    return () => {
      revision++
      icons.removeEventListener(url, refresh)
    }
  }, [url])
  return (
    <span
      aria-hidden
      className={'site-icon ' + tint(host)}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.47) }}
    >
      {source ? (
        <img
          key={url}
          src={source}
          loading="lazy"
          alt=""
          width={size}
          height={size}
          draggable={false}
          onError={() => setSource('')}
        />
      ) : (
        host.slice(0, 1).toUpperCase() || '·'
      )}
    </span>
  )
}

export function FormFooter({
  close,
  action,
  disabled,
}: {
  close: () => void
  action?: string
  disabled?: boolean
}) {
  const { t, busy } = useApp()
  return (
    <footer className="actions">
      <button type="button" onClick={close}>
        {t('cancel')}
      </button>
      <button className="primary" type="submit" disabled={busy || disabled}>
        {busy ? t('working') : (action ?? t('save'))}
      </button>
    </footer>
  )
}
