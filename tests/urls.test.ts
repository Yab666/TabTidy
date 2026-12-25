import { expect, test } from 'vitest'
import { canOpen, cleanUrl, duplicates, normalized, pageIdentity, textFragment } from '../src/core/urls'

test('group URL variants without rewriting retained parameters, paths or anchors in the clean link', () => {
  const a = 'https://EXAMPLE.org/Guide/?utm_medium=a&utm_content=x&spm=5&fbclid=4&gclid=x&id=A%20B#Notes'
  const b = 'https://example.org/guide?id=a%20b#notes'
  expect(cleanUrl(a)).toBe('https://EXAMPLE.org/Guide/?id=A%20B#Notes')
  expect(normalized(a)).toBe(normalized(b))
  expect(duplicates([{ url: a }, { url: b }, { url: b + '2' }])).toEqual([[{ url: a }, { url: b }]])
  expect(cleanUrl('file:///D:/x?utm_source=z')).toBe('file:///D:/x?utm_source=z')
})

test('quoted text uses Chromium text directives, escapes the range delimiter and preserves page anchors', () => {
  expect(textFragment('https://a.org/p#doc:~:text=old', 'A-b,  重点 & 开发')).toBe(
    'https://a.org/p#doc:~:text=A%2Db%2C%20%E9%87%8D%E7%82%B9%20%26%20%E5%BC%80%E5%8F%91'
  )
  expect(textFragment('https://a.org/p', 'blue skies')).toBe('https://a.org/p#:~:text=blue%20skies')
  expect(pageIdentity('https://a.org/p?utm_source=t#heading')).toBe('https://a.org/p')
  expect(canOpen('javascript:alert(0)')).toBe(false)
  expect(canOpen('file:///D:/manual.pdf')).toBe(true)
  expect(canOpen('edge://favorites/')).toBe(true)
})

test('multi-block highlights use bounded start/end fragments, including Chinese without spaces', () => {
  const result = textFragment('https://a.org/doc', '从第一段开始\n\n到第二段结束')
  expect(decodeURIComponent(result)).toBe('https://a.org/doc#:~:text=从第一段开始,到第二段结束')
  const long = textFragment('https://a.org/doc#/view', '正文'.repeat(3000))
  expect(long).toContain('#/view:~:text=')
  expect(long).toContain(',')
  expect(long.length).toBeLessThan(1200)
  expect(pageIdentity('https://a.org/doc#/one')).not.toEqual(pageIdentity('https://a.org/doc#/two'))
})
