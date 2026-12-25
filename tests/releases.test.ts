import { spawnSync } from 'node:child_process'
import { expect, test } from 'vitest'
import { checkRelease, compareVersions, version } from '../src/core/releases'

test('SemVer compares numeric components, prereleases and build labels without floating point coercion', () => {
  const ordered = [
    'v0.1.0-alpha',
    '0.1.0-alpha.2',
    '0.1.0-alpha.10',
    '0.1.0-beta',
    '0.1.0',
    'v0.2.0',
    '0.10.0',
    '1.0.0',
  ]
  for (let i = 1; i < ordered.length; i++) {
    expect(compareVersions(ordered[i - 1], ordered[i])).toBe(-1)
    expect(compareVersions(ordered[i], ordered[i - 1])).toBe(1)
  }
  expect(compareVersions('v0.1.0+native', '0.1.0')).toBe(0)
  for (const v of ['alpha', '0.1', '0.1.01', '0.1.0-01']) expect(() => compareVersions(v, '0.1.0')).toThrow()
})

test('real GitHub endpoint selects a trusted Chromium ZIP, separates no releases and blocked requests, respects forks', async () => {
  expect(version).toBe('0.1.0')
  const base = 'https://github.com/Yab666/TabTidy/releases/'
  const url = base + 'download/v0.2.0/tabtidy-v0.2.0-chromium.zip'
  const data = {
    tag_name: 'v0.2.0',
    published_at: '2026-12-02T11:00:00Z',
    body: '## Improved search',
    html_url: base + 'tag/v0.2.0',
    assets: [
      { name: 'bad.zip', browser_download_url: 'javascript:alert(0)' },
      { name: 'tabtidy-v0.2.0-chromium.zip', browser_download_url: url },
    ],
  }
  const value = await checkRelease(undefined, async (req) => {
    expect(req).toBe('https://api.github.com/repos/Yab666/TabTidy/releases/latest')
    return Response.json(data)
  })
  expect(value).toMatchObject({
    status: 'new',
    tag: 'v0.2.0',
    zip: url,
    summary: 'Improved search',
    url: base + 'tag/v0.2.0',
  })
  expect(
    (
      await checkRelease('user/fork', async (req) => {
        expect(req).toBe('https://api.github.com/repos/user/fork/releases/latest')
        return new Response(null, { status: 404 })
      })
    ).status
  ).toBe('none')
  expect(
    (await checkRelease(undefined, async () => Response.json({ ...data, tag_name: 'v0.1.0' }))).status
  ).toBe('current')
  await expect(checkRelease('../../secrets')).rejects.toThrow('badRepo')
  await expect(checkRelease(undefined, async () => new Response(null, { status: 403 }))).rejects.toThrow(
    'HTTP 403'
  )
})

test('release notes come from the matching changelog section, and a mismatched tag fails before publishing', () => {
  const notes = (tag: string) =>
    spawnSync(process.execPath, ['scripts/release-notes.mjs', tag], { encoding: 'utf8' })
  const result = notes('v' + version)
  expect(result.status).toBe(0)
  expect(result.stdout.trim().length).toBeGreaterThan(100)
  expect(result.stdout).not.toContain('## v')
  expect(notes('v' + version + '-other').status).not.toBe(0)
})
