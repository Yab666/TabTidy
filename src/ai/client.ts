export interface ModelConfig {
  kind: 'openai' | 'ollama'
  baseUrl: string
  model: string
  key: string
}

export const defaults: Record<ModelConfig['kind'], ModelConfig> = {
  openai: { kind: 'openai', baseUrl: 'https://api.openai.com/v1', model: '', key: '' },
  ollama: { kind: 'ollama', baseUrl: 'http://127.0.0.1:11434', model: '', key: '' },
}

export function configured(config: ModelConfig) {
  return !!(config.model.trim() && config.baseUrl.trim() && (config.kind === 'ollama' || config.key.trim()))
}

export function secureEndpoint(raw: string) {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new Error('badEndpoint')
  }
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
  if (
    (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) ||
    url.username ||
    url.password ||
    url.hash ||
    url.search
  ) {
    throw new Error('badEndpoint')
  }
  return url.href.replace(/\/+$/, '')
}
async function request(
  config: ModelConfig,
  path: string,
  send: typeof fetch,
  body?: unknown,
  signal?: AbortSignal,
  stream = false
) {
  const headers = new Headers({
    Accept: stream ? 'text/event-stream, application/x-ndjson, application/json' : 'application/json',
  })
  if (body) headers.set('Content-Type', 'application/json')
  if (config.kind === 'openai' && config.key.trim())
    headers.set('Authorization', 'Bearer ' + config.key.trim())
  const timeout = AbortSignal.timeout(body ? 120000 : 20000)
  const abort = signal ? AbortSignal.any([signal, timeout]) : timeout
  abort.throwIfAborted()
  const res = await send(secureEndpoint(config.baseUrl) + path, {
    headers,
    credentials: 'omit',
    redirect: 'error',
    referrerPolicy: 'no-referrer',
    method: body ? 'POST' : 'GET',
    body: body ? JSON.stringify(body) : undefined,
    signal: abort,
  })
  abort.throwIfAborted()
  if (!res.ok) throw new Error('HTTP ' + res.status)
  return { res, abort }
}

async function readJson({ res, abort }: { res: Response; abort: AbortSignal }) {
  try {
    const value = await res.json()
    abort.throwIfAborted()
    return value
  } catch {
    abort.throwIfAborted()
    throw new Error('badReply')
  }
}

export async function models(config: ModelConfig, send = fetch): Promise<string[]> {
  const local = config.kind === 'ollama'
  const data = await readJson(await request(config, local ? '/api/tags' : '/models', send))
  const list: unknown[] = local ? data?.models : data?.data
  if (!Array.isArray(list)) throw new Error('badReply')
  const names = list.map((row) => (row as Record<string, unknown>)?.[local ? 'name' : 'id'])
  return [...new Set(names.filter((item): item is string => typeof item === 'string' && !!item.trim()))]
}

function chat(
  config: ModelConfig,
  system: string,
  user: string,
  stream: boolean,
  send: typeof fetch,
  signal?: AbortSignal
) {
  if (!configured(config)) throw new Error('configure')
  return request(
    config,
    config.kind === 'ollama' ? '/api/chat' : '/chat/completions',
    send,
    {
      model: config.model.trim(),
      stream,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
    },
    signal,
    stream
  )
}

async function message(config: ModelConfig, response: Awaited<ReturnType<typeof chat>>) {
  const data = await readJson(response)
  const text = config.kind === 'ollama' ? data?.message?.content : data?.choices?.[0]?.message?.content
  if (typeof text !== 'string' || !text.trim()) throw new Error('badReply')
  return text.trim()
}

export async function complete(
  config: ModelConfig,
  system: string,
  user: string,
  signal?: AbortSignal,
  send = fetch
) {
  return message(config, await chat(config, system, user, false, send, signal))
}

export async function completeStream(
  config: ModelConfig,
  system: string,
  user: string,
  onDelta: (text: string) => void,
  signal?: AbortSignal,
  send = fetch
) {
  const response = await chat(config, system, user, true, send, signal)
  const { res, abort } = response
  if (/^application\/json(?:\s*;|$)/i.test(res.headers.get('Content-Type') ?? '')) {
    const text = await message(config, response)
    onDelta(text)
    abort.throwIfAborted()
    return text
  }
  if (!res.body) throw new Error('badReply')
  const local = config.kind === 'ollama'
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let output = ''
  function line(raw: string) {
    if (!local && !raw.startsWith('data:')) return false
    const data = (local ? raw : raw.slice(5)).trim()
    if (!data) return false
    if (!local && data === '[DONE]') return true
    let frame
    try {
      frame = JSON.parse(data)
    } catch {
      throw new Error('badReply')
    }
    if (!frame || frame.error) throw new Error('badReply')
    const delta = local ? frame.message?.content : frame.choices?.[0]?.delta?.content
    if (typeof delta === 'string' && delta) {
      output += delta
      onDelta(delta)
      abort.throwIfAborted()
    }
    return local && frame.done === true
  }
  const cancel = () => void reader.cancel().catch(() => {})
  abort.addEventListener('abort', cancel, { once: true })
  try {
    abort.throwIfAborted()
    while (true) {
      const { value, done } = await reader.read()
      abort.throwIfAborted()
      buffer += decoder.decode(value, { stream: !done })
      const lines = buffer.split(/[\r\n]/)
      buffer = done ? '' : lines.pop()!
      if (lines.some(line) || done) break
    }
    if (!output.trim()) throw new Error('badReply')
    return output.trim()
  } finally {
    abort.removeEventListener('abort', cancel)
    cancel()
    reader.releaseLock()
  }
}
