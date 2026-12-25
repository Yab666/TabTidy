import pkg from '../../package.json'

export const version = pkg.version
export const defaultRepo = 'Yab666/TabTidy'

function parts(value: string) {
  const match =
    /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*))?(?:\+[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*)?$/.exec(
      value
    )
  const suffix = match?.[4]?.split('.') ?? []
  if (!match || suffix.some((id) => /^0\d+$/.test(id))) throw new Error('badVersion')
  return { core: match.slice(1, 4).map((v) => BigInt(v)), suffix }
}

export function compareVersions(a: string, b: string) {
  const left = parts(a),
    right = parts(b)
  for (let i = 0; i < 3; i++) {
    if (left.core[i] !== right.core[i]) return left.core[i] < right.core[i] ? -1 : 1
  }
  const x = left.suffix,
    y = right.suffix
  if (!!x.length !== !!y.length) return x.length ? -1 : 1
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if (x[i] === y[i]) continue
    if (!x[i] || !y[i]) return !x[i] ? -1 : 1
    const n = /^\d+$/.test(x[i]),
      m = /^\d+$/.test(y[i])
    if (n !== m) return n ? -1 : 1
    if (n) return BigInt(x[i]) < BigInt(y[i]) ? -1 : 1
    return x[i] < y[i] ? -1 : 1
  }
  return 0
}

export interface Release {
  repo: string
  checked: number
  status: 'new' | 'none' | 'current'
  tag?: string
  published?: string
  summary?: string
  zip?: string
  url: string
}

export function validRepo(name: string) {
  return /^[a-z0-9][a-z0-9-]{0,38}\/[a-z0-9_.-]{1,100}$/i.test(name) && !/\/\.{1,2}$/.test(name)
}

export async function checkRelease(repo = defaultRepo, send = fetch): Promise<Release> {
  if (!validRepo(repo)) throw new Error('badRepo')
  const base = 'https://github.com/' + repo + '/releases'
  const checked = Date.now()
  const res = await send('https://api.github.com/repos/' + repo + '/releases/latest', {
    headers: { Accept: 'application/vnd.github+json' },
    cache: 'no-store',
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    signal: AbortSignal.timeout(15000),
  })
  if (res.status === 404) return { repo, checked, status: 'none', url: base }
  if (!res.ok) throw new Error('HTTP ' + res.status)
  const data = await res.json()
  const tag = data?.tag_name
  if (typeof tag !== 'string' || data.draft || data.prerelease) throw new Error('badVersion')
  const status = compareVersions(tag, version) > 0 ? 'new' : 'current'
  const assets = Array.isArray(data.assets) ? data.assets : []
  const links: string[] = []
  for (const asset of assets) {
    const link = asset?.browser_download_url
    if (
      typeof link === 'string' &&
      link.toLowerCase().startsWith(base.toLowerCase() + '/download/') &&
      /\.zip$/i.test(link) &&
      !link.includes('..')
    )
      links.push(link)
  }
  const published =
    typeof data.published_at === 'string' && Number.isFinite(Date.parse(data.published_at))
      ? data.published_at
      : undefined
  const summary =
    typeof data.body === 'string'
      ? data.body
          .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
          .replace(/[#*`]+/g, '')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 230)
      : ''
  return {
    repo,
    checked,
    status,
    tag,
    published,
    summary,
    url: base + '/tag/' + tag,
    zip: links.find((v) => /chromium\.zip$/i.test(v)) ?? links[0],
  }
}
