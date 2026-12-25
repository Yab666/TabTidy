import { canOpen } from './urls'
import type { Drift } from '../engine/engine.mjs'

export function publicPage(raw: string) {
  if (!canOpen(raw)) return false
  const url = new URL(raw)
  const host = url.hostname.toLowerCase().replace(/\.$/, '')
  if (!['http:', 'https:'].includes(url.protocol) || !host.includes('.') || host.includes(':')) return false
  if (/^\d+(\.\d+){3}$/.test(host)) {
    const [a, b] = host.split('.').map(Number)
    return !(
      [0, 10, 127].includes(a) ||
      a >= 224 ||
      (a === 100 && b >= 64 && b < 128) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b < 32) ||
      (a === 192 && (b === 168 || b === 0)) ||
      (a === 198 && [18, 19].includes(b))
    )
  }
  return (
    !/(^|\.)(localhost|local|internal|intranet|lan|home|corp|private|localdomain|invalid|onion|arpa)$/.test(
      host
    ) && host.split('.').every((part) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(part))
  )
}

export type ProbeStatus =
  | 'ok'
  | 'dead'
  | 'timeout'
  | 'restricted'
  | 'skipped'
  | 'error'
  | 'redirect'
  | 'drift'
export interface Result {
  status: ProbeStatus
  code?: number
  evidence?: { currentTitle: string; reason: NonNullable<Drift['reason']>; distance?: number; host?: string }
}

type Inspect = (response: Response, finalUrl: string) => Promise<Result['evidence']>

export async function probe(
  raw: string,
  signal?: AbortSignal,
  send = fetch,
  inspect?: Inspect
): Promise<Result> {
  if (!publicPage(raw)) return { status: 'skipped' }
  const timer = AbortSignal.timeout(9000)
  const options: RequestInit = {
    credentials: 'omit',
    cache: 'no-store',
    redirect: 'manual',
    referrerPolicy: 'no-referrer',
    signal: signal ? AbortSignal.any([signal, timer]) : timer,
  }
  try {
    let url = raw
    let response = await send(url, options)
    for (let hop = 0; hop < 4 && [301, 302, 303, 307, 308].includes(response.status); hop++) {
      const next = response.headers.get('location')
      if (!next) break
      const target = new URL(next, url)
      if (!publicPage(target.href) || (url.startsWith('https:') && target.protocol !== 'https:')) break
      await response.body?.cancel()
      url = target.href
      response = await send(url, options)
    }
    if (
      inspect &&
      response.status === 200 &&
      response.body &&
      /^(text\/html|application\/xhtml\+xml)\b/i.test(response.headers.get('content-type') ?? '')
    ) {
      const evidence = await inspect(response, url)
      if (evidence) return { status: 'drift', code: 200, evidence }
    }
    void response.body?.cancel().catch(() => {})
    const code = response.status
    if ([401, 403, 407, 429, 451].includes(code)) return { status: 'restricted', code }
    if ([404, 410].includes(code)) return { status: url === raw ? 'dead' : 'redirect', code }
    if (response.type === 'opaqueredirect' || (code >= 300 && code < 400)) return { status: 'redirect', code }
    return { status: response.ok ? 'ok' : 'error', code }
  } catch (error) {
    if (signal?.aborted) throw signal.reason
    return { status: timer.aborted || (error as Error).name === 'TimeoutError' ? 'timeout' : 'error' }
  }
}
