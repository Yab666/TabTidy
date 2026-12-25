import { secureEndpoint } from '../ai/client'

export type Cloud =
  | { kind: 'gist'; id: string; token: string }
  | {
      kind: 'webdav'
      url: string
      user: string
      password: string
    }

async function transfer(settings: Cloud, send: typeof fetch, json?: string) {
  const headers = new Headers()
  const writing = json !== undefined
  let method = 'GET',
    url: string,
    body: string | undefined
  if (settings.kind === 'gist') {
    const id = settings.id.trim()
    if (!settings.token.trim() || (!id && !writing) || (id && !/^[a-f0-9]+$/i.test(id)))
      throw new Error('badCloud')
    url = 'https://api.github.com/gists' + (id ? '/' + id : '')
    headers.set('Authorization', 'Bearer ' + settings.token.trim())
    headers.set('Accept', 'application/vnd.github+json')
    if (writing) {
      method = id ? 'PATCH' : 'POST'
      body = JSON.stringify({
        ...(!id && { public: false, description: 'TabTidy' }),
        files: { 'tabtidy.json': { content: json } },
      })
    }
  } else {
    url = secureEndpoint(settings.url)
    if (settings.user) {
      const bytes = new TextEncoder().encode(settings.user + ':' + settings.password)
      headers.set('Authorization', 'Basic ' + btoa(Array.from(bytes, (v) => String.fromCharCode(v)).join('')))
    }
    if (writing) {
      method = 'PUT'
      body = json
    }
  }
  if (writing) headers.set('Content-Type', 'application/json')
  const response = await send(url, {
    method,
    headers,
    body,
    redirect: 'error',
    referrerPolicy: 'no-referrer',
    credentials: 'omit',
    cache: 'no-store',
    signal: AbortSignal.timeout(45000),
  })
  if (!response.ok) throw new Error('HTTP ' + response.status)
  return response
}

export async function upload(settings: Cloud, json: string, send = fetch): Promise<Cloud> {
  const response = await transfer(settings, send, json)
  if (settings.kind === 'webdav') return settings
  const data = await response.json()
  if (!data.id || !/^[a-f0-9]+$/i.test(data.id)) throw new Error('badCloud')
  return { ...settings, id: data.id }
}

export async function download(settings: Cloud, send = fetch): Promise<string> {
  const response = await transfer(settings, send)
  if (settings.kind === 'webdav') return response.text()
  const file = (await response.json())?.files?.['tabtidy.json']
  if (
    file?.truncated &&
    typeof file.raw_url === 'string' &&
    file.raw_url.startsWith('https://gist.githubusercontent.com/')
  ) {
    const raw = await send(file.raw_url, {
      credentials: 'omit',
      redirect: 'error',
      signal: AbortSignal.timeout(30000),
    })
    if (!raw.ok) throw new Error('HTTP ' + raw.status)
    return raw.text()
  }
  if (!file || typeof file.content !== 'string' || file.truncated) throw new Error('badBackup')
  return file.content
}
