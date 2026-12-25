import { expect, test } from 'vitest'
import { fetchPage } from '../src/background/article'

test('extracts inert HTML metadata and at most 1500 article characters, excluding scripts and navigation', async () => {
  const html =
    '<title> A &amp; B </title><meta content="Short intro" name="description"><body>' +
    '<nav>Ads</nav><main>First <script>test()</script>paragraph.<p>' +
    '文'.repeat(1700) +
    '</p></main>'
  const page = await fetchPage('https://example.org/', async (_url, init) => {
    expect(init).toMatchObject({ credentials: 'omit', redirect: 'error' })
    return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } })
  })
  expect(page).toMatchObject({ title: 'A & B', description: 'Short intro' })
  expect(page.text.startsWith('First paragraph.')).toBe(true)
  expect(page.text).toHaveLength(1500)
  await expect(fetchPage('http://127.0.0.1', async () => new Response(html))).rejects.toThrow('skipped')
  await expect(fetchPage('https://example.org/file', async () => new Response(html))).rejects.toThrow(
    'notHtml'
  )
})
