// @vitest-environment jsdom
import { expect, test } from 'vitest'
import { readDocument } from '../src/platform/document'

test('reads the loaded DOM, excluding navigation, forms, hidden text and private input values', () => {
  document.head.innerHTML = '<title>My account</title><meta name="description" content="Read">'
  document.body.innerHTML =
    '<nav>ads</nav><article><p>Members only</p><form>password<input value="private"></form>' +
    '<p hidden>hidden</p><p style="display:none">invisible</p><p>Later</p>' +
    '正'.repeat(18000) +
    '</article>'
  const page = readDocument()
  expect(page).toMatchObject({ title: 'My account', description: 'Read', source: 'dom', url: location.href })
  expect(page.text).toContain('Members only')
  expect(page.text).toContain('Later')
  expect(page.text).not.toMatch(/password|private|ads|hidden|invisible/)
  expect(page.text).toHaveLength(16000)
})
