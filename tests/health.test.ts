import { expect, test } from 'vitest'
import { Batch } from '../src/core/batch'
import { probe } from '../src/core/health'

test('redirects are revalidated before access and unsafe destinations never receive requests', async () => {
  for (const target of [
    'http://127.0.0.1/',
    'http://internal/',
    'file:///D:/test',
    'http://downgrade.example.com',
  ]) {
    let requests = 0
    const result = await probe('https://old.example.com', undefined, async () => {
      requests++
      return new Response(null, { status: 302, headers: { location: target } })
    })
    expect(requests).toBe(1)
    expect(result.status).toBe('redirect')
  }
  const requests: string[] = []
  const result = await probe(
    'https://old.example.com/article',
    undefined,
    async (url, options) => {
      requests.push(String(url))
      expect(options).toMatchObject({
        redirect: 'manual',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
      })
      return requests.length === 1
        ? new Response(null, { status: 301, headers: { location: 'https://new.example.com/parking' } })
        : new Response('sale', { headers: { 'content-type': 'text/html' } })
    },
    async (response, url) => ({
      currentTitle: await response.text(),
      reason: 'sale',
      host: new URL(url).hostname,
    })
  )
  expect(requests).toEqual(['https://old.example.com/article', 'https://new.example.com/parking'])
  expect(result).toMatchObject({
    status: 'drift',
    code: 200,
    evidence: { reason: 'sale', host: 'new.example.com' },
  })
})

test('only HTTP 404/410 qualifies for removal, never timeouts, sign-in gates or private URLs', async () => {
  const unsafe = [
    'file:///d:/doc',
    'edge://flags',
    'http://localhost:8000',
    'http://10.1.2.3',
    'http://printer.local',
    'http://127.1',
    'http://[::ffff:127.0.0.1]',
    'http://169.254.169.254',
    'http://printer',
    'https://user:secret@example.org',
    'http://172.31.4.3/',
    'http://192.168.1.1/',
  ]
  for (const url of unsafe)
    expect((await probe(url, undefined, async () => new Response())).status).toBe('skipped')
  const cases = [
    [200, 'ok'],
    [404, 'dead'],
    [410, 'dead'],
    [401, 'restricted'],
    [403, 'restricted'],
    [429, 'restricted'],
    [500, 'error'],
    [301, 'redirect'],
  ] as const
  for (const [code, status] of cases) {
    expect(
      await probe('https://example.org', undefined, async () => new Response(null, { status: code }))
    ).toEqual({ status, code })
  }
  for (const name of ['TimeoutError', 'TypeError']) {
    const result = await probe('https://example.org', undefined, async () => {
      throw new DOMException('failed', name)
    })
    expect(result.status).toBe(name === 'TimeoutError' ? 'timeout' : 'error')
  }
})

test('scan limits concurrency, pauses pending work, resumes once and aborts in-flight requests on stop', async () => {
  const batch = new Batch()
  const started: number[] = []
  const end = new Map<number, () => void>()
  const task = batch.run(
    [1, 2, 3, 4],
    (id, signal) =>
      new Promise<void>((resolve) => {
        started.push(id)
        end.set(id, resolve)
        signal.addEventListener('abort', resolve.bind(null, undefined))
      }),
    2
  )
  batch.pause()
  expect(started).toEqual([1, 2])
  end.get(1)!()
  await Promise.resolve()
  expect(started).toEqual([1, 2])
  batch.resume()
  await Promise.resolve()
  expect(started).toEqual([1, 2, 3])
  batch.stop()
  await task
  expect(started).not.toContain(4)
})
