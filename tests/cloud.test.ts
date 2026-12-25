import { expect, test } from 'vitest'
import { download, upload, type Cloud } from '../src/backup/cloud'

test('Gist creation is unlisted, later writes update the same file, WebDAV uses PUT and both read back JSON', async () => {
  const settings: Cloud[] = [
    { kind: 'gist', id: '', token: 'example' },
    { kind: 'webdav', url: 'https://dav.example/TabTidy.json', user: '用户', password: 'local-test' },
  ]
  for (const config of settings) {
    const calls: string[] = []
    let bytes = ''
    const send: typeof fetch = async (_url, init) => {
      calls.push(init?.method ?? 'GET')
      expect(init?.redirect).toBe('error')
      if (config.kind === 'webdav') {
        if (init?.body) bytes = String(init.body)
        return new Response(bytes)
      }
      if (init?.body) {
        const payload = JSON.parse(String(init.body))
        if (init.method === 'POST') expect(payload.public).toBe(false)
        bytes = payload.files['tabtidy.json'].content
        return Response.json({ id: 'abcd1234' })
      }
      return Response.json({ files: { 'tabtidy.json': { content: bytes } } })
    }
    const updated = await upload(config, 'first', send)
    await upload(updated, 'second', send)
    expect(await download(updated, send)).toBe('second')
    expect(calls).toEqual(config.kind === 'gist' ? ['POST', 'PATCH', 'GET'] : ['PUT', 'PUT', 'GET'])
  }
})
