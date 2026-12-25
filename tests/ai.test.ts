import { expect, test } from 'vitest'
import { complete, completeStream, models, type ModelConfig } from '../src/ai/client'
import { planChanges } from '../src/ai/plan'
import { askAbout, enrich, extractPartialAnswer, propose } from '../src/ai/tasks'
import { indexTree } from '../src/core/tree'

const open: ModelConfig = {
  kind: 'openai',
  baseUrl: 'https://ai.example/v1/',
  model: 'local-test',
  key: 'fixture',
}
const ollama: ModelConfig = { kind: 'ollama', baseUrl: 'http://127.0.0.1:11434', model: 'qwen', key: '' }

function splitBytes(body: string, type: string) {
  const bytes = new TextEncoder().encode(body)
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const byte of bytes) controller.enqueue(Uint8Array.of(byte))
      controller.close()
    },
  })
  return new Response(stream, { headers: { 'Content-Type': type + '; charset=utf-8' } })
}

const frame = (content: string) => 'data: ' + JSON.stringify({ choices: [{ delta: { content } }] }) + '\r\n\r\n'

test('OpenAI SSE handles byte splits, comments, role-only frames and stops at DONE', async () => {
  const received: string[] = []
  const result = await completeStream(open, 'system', 'question', (s) => received.push(s), undefined, async (url, init) => {
    expect(String(url)).toBe(open.baseUrl + 'chat/completions')
    expect(JSON.parse(String(init?.body)).stream).toBe(true)
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer fixture')
    return splitBytes(': ping\n\ndata: {"choices":[{"delta":{"role":"assistant"}}]}\n\n' +
      frame('中文') + frame(' ✨') + 'data: [DONE]\n\n' + frame('ignore'), 'text/event-stream')
  })
  expect(result).toBe('中文 ✨')
  expect(received).toEqual(['中文', ' ✨'])
})

test('Ollama NDJSON includes the final delta without a trailing newline', async () => {
  const received: string[] = []
  const result = await completeStream(ollama, '逗号', '测试', (text) => received.push(text), undefined, async (url, init) => {
    expect(String(url)).toBe(ollama.baseUrl + '/api/chat')
    expect(JSON.parse(String(init?.body)).stream).toBe(true)
    expect(new Headers(init?.headers).has('Authorization')).toBe(false)
    return splitBytes('{"message":{"content":"早"},"done":false}\n{"message":{"content":"安"},"done":true}', 'application/x-ndjson')
  })
  expect(received).toEqual(['早', '安'])
  expect(result).toBe('早安')
})

test('non-streaming JSON relays return one delta for either protocol', async () => {
  for (const config of [open, ollama]) {
    const received: string[] = []
    const message = { content: 'Hello' }
    const result = await completeStream(config, 'a', 'b', (s) => received.push(s), undefined,
      async () => Response.json(config === open ? { choices: [{ message }] } : { message }))
    expect(received).toEqual(['Hello'])
    expect(result).toBe('Hello')
  }
})

test('abort interrupts a pending stream read and cancels its source', async () => {
  const controller = new AbortController()
  let cancelled = false
  const stream = new ReadableStream<Uint8Array>({
    start(writer) { writer.enqueue(new TextEncoder().encode(frame('a'))) },
    cancel() { cancelled = true },
  })
  const result = completeStream(open, 'system', 'question', () => {
    setTimeout(() => controller.abort(), 0)
  }, controller.signal, async () => new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } }))
  await expect(result).rejects.toMatchObject({ name: 'AbortError' })
  expect(cancelled).toBe(true)
})

test('preview decodes complete escapes only and ignores protocol fields and nested strings', () => {
  const prefix = '\x60\x60\x60json\n{"hits":[{"answer":"never show"}], "answer" : "'
  expect(extractPartialAnswer('{"ans')).toBe('')
  expect(extractPartialAnswer(prefix + 'Hi\\')).toBe('Hi')
  expect(extractPartialAnswer(prefix + 'Hi\\n\\u4e')).toBe('Hi\n')
  expect(extractPartialAnswer(prefix + '\\u4e2d\\ud83c')).toBe('中')
  expect(extractPartialAnswer(prefix + '\\u4e2d\\ud83c\\udf0a\\"\\\\\\/\\r\\t"}')).toBe('中🌊"\\/\r\t')
})

test('model discovery and chat use the selected protocol, keep credentials out of Ollama and reject insecure relays', async () => {
  const used: string[] = []
  const send: typeof fetch = async (endpoint, init) => {
    const url = new URL(String(endpoint))
    used.push(url.pathname)
    const local = url.hostname === '127.0.0.1'
    expect(new Headers(init?.headers).get('Authorization')).toBe(local ? null : 'Bearer fixture')
    if (init?.body) {
      const request = JSON.parse(String(init.body))
      expect(request.stream).toBe(false)
      expect(request.model).toBe(local ? 'qwen' : 'local-test')
      const message = { content: 'ok' }
      return Response.json(local ? { message } : { choices: [{ message }] })
    }
    return Response.json(local ? { models: [{ name: 'qwen' }] } : { data: [{ id: 'local-test' }] })
  }
  for (const config of [open, ollama]) {
    expect(await models(config, send)).toEqual([config.model])
    expect(await complete(config, 'Test', 'Hello', undefined, send)).toBe('ok')
  }
  expect(used).toEqual(['/v1/models', '/v1/chat/completions', '/api/tags', '/api/chat'])
  await expect(models({ ...open, baseUrl: 'http://remote.example' }, send)).rejects.toThrow('badEndpoint')
})

const books = indexTree([
  {
    id: '0',
    title: '',
    children: [
      {
        id: '1',
        title: 'Docs',
        children: [
          { id: '2', title: 'Home', url: 'https://example.org/a?token=PRIVATE' },
          { id: '3', title: 'Other', url: 'https://example.org/something' },
        ],
      },
    ],
  },
]).items
books[0].info.note = 'PRIVATE'
books[0].info.excerpts = [{ text: 'Select preview for publishing.', created: 2 }]
books[0].info.page = {
  title: 'Help',
  description: '',
  text: 'Guide to publishing',
  capturedAt: 1,
  source: 'dom',
}

test('deep answers use bounded local evidence and discard invented IDs and unsupported quotes', async () => {
  const result = await askAbout(open, 'How do I publish?', books, 'en', undefined, async (_url, init) => {
    const payload = String(init?.body)
    expect(payload).toContain('Guide to publishing')
    expect(payload).toContain('Select preview')
    expect(payload).not.toContain('PRIVATE')
    return Response.json({
      choices: [
        {
          message: {
            content: JSON.stringify({
              answer: 'Choose preview.',
              hits: [
                { id: '99', quote: 'fake' },
                { id: '2', quote: 'Select preview for publishing.' },
                { id: '3', quote: 'made up' },
              ],
            }),
          },
        },
      ],
    })
  })
  expect(result.answer).toBe('Choose preview.')
  expect(result.hits.map((h) => h.bookmark.id)).toEqual(['2', '3'])
  expect(result.hits[0].quote).toBe('Select preview for publishing.')
  expect(result.hits[1].quote).toBeUndefined()
})

test('streamed answers reveal decoded text before verified sources, never the envelope', async () => {
  const chunks = ['\x60\x60\x60json\n{"ans', 'wer":"Hi\\', 'n\\u4e', '2d', '文",',
    '"hits":[{"id":"2","quote":"Select preview"},{"id":"99","quote":"fake"}]}\n\x60\x60\x60']
  const previews: string[] = []
  const result = await askAbout(open, 'preview', books, 'en', undefined,
    async () => splitBytes(chunks.map(frame).join('') + 'data: [DONE]', 'text/event-stream'),
    undefined, (s) => previews.push(s))
  expect(previews).toEqual(['Hi', 'Hi\n', 'Hi\n中', 'Hi\n中文'])
  expect(result.answer).toBe(previews.at(-1))
  expect(result.hits).toEqual([{ bookmark: books[0], quote: 'Select preview' }])
  await expect(askAbout(open, 'preview', books, 'en', undefined,
    async () => splitBytes(frame('{"answer":"truncated'), 'text/event-stream'))).rejects.toThrow('badReply')
})

test('enrichment proposes 2–3 distinct tags, a short summary and locally searchable keywords only for requested IDs', async () => {
  const send = async () =>
    Response.json({
      message: {
        content: JSON.stringify({
          items: [
            {
              id: '2',
              tags: ['图片', '工具', '工具'],
              summary: '免费去除背景。',
              keywords: ['抠图', '去背景'],
            },
            { id: '999', tags: ['A', 'B'], summary: '胡编', keywords: ['C'] },
          ],
        }),
      },
    })
  const progress: number[] = []
  const result = await enrich(ollama, [books[0]], (n) => progress.push(n), undefined, send)
  expect(result).toEqual([
    { id: '2', tags: ['图片', '工具'], summary: '免费去除背景。', keywords: ['抠图', '去背景'] },
  ])
  expect(progress.at(-1)).toBe(1)
  await expect(
    enrich(
      ollama,
      books,
      () => {},
      undefined,
      async () => Response.json({ message: { content: 'Not JSON' } })
    )
  ).rejects.toThrow('badReply')
})

test('model output becomes independently selectable moves and renames, with no arbitrary IDs, URL changes or deletions', async () => {
  const lib = indexTree([
    {
      id: '0',
      title: '',
      children: [
        {
          id: '1',
          title: 'Docs',
          children: [
            { id: '2', title: 'Home', url: 'https://example.org/a' },
            { id: '3', title: 'Other', url: 'https://example.org/something' },
            { id: '4', title: 'Design', children: [] },
          ],
        },
      ],
    },
  ])
  const send = async () =>
    Response.json({
      message: {
        content: JSON.stringify({
          changes: [
            { id: '2', folder: 'Design/Icons', title: 'Icons', url: 'https://bad.example/' },
            { id: '3', folder: 'Hidden', title: 'Not sent to AI' },
            { id: '8', delete: true },
          ],
        }),
      },
    })
  const proposals = await propose(ollama, 'Group by subject', [lib.items[0]], () => {}, undefined, send)
  const plan = planChanges(lib, proposals, '1')
  expect(plan.map((p) => p.kind)).toEqual(['move', 'rename'])
  expect(plan[0]).toMatchObject({ baseId: '4', create: ['Icons'], path: ['Docs', 'Design', 'Icons'] })
  expect(plan[1]).toMatchObject({ title: 'Icons', item: { id: '2', url: 'https://example.org/a' } })
  expect(plan[1].key).not.toBe(plan[0].key)
})

test('a matching older highlight survives the evidence budget and unrelated page text is not sent', async () => {
  const items = structuredClone(books)
  items[0].info.excerpts.unshift({ text: '打印之前校对版权', created: 0 })
  for (let i = 0; i < 10; i++) items[0].info.excerpts.push({ text: '这是一条其他摘录 ' + i, created: i + 3 })
  items[1].info.page = {
    title: 'Private',
    text: 'confidential',
    description: '',
    source: 'dom',
    capturedAt: 1,
  }
  await askAbout(ollama, '校对版权', items, 'zh-CN', undefined, async (_, init) => {
    const documents = JSON.parse(JSON.parse(String(init?.body)).messages[1].content).documents
    expect(documents).toHaveLength(1)
    expect(documents[0].excerpts).toContain('打印之前校对版权')
    expect(documents[0].excerpts.length).toBeLessThanOrEqual(6)
    expect(JSON.stringify(documents)).not.toContain('confidential')
    return Response.json({
      message: { content: JSON.stringify({ answer: '原文有说明', hits: [{ id: '2', quote: '校对版权' }] }) },
    })
  })
})

test('a semantic fallback without lexical matches receives titles and domains, never unrelated excerpts', async () => {
  await askAbout(ollama, '火山喷发', books, 'zh-CN', undefined, async (_, init) => {
    const { documents } = JSON.parse(JSON.parse(String(init?.body)).messages[1].content)
    expect(documents).toHaveLength(2)
    expect(documents[0]).toEqual({ id: '2', title: 'Home', domain: 'example.org' })
    return Response.json({ message: { content: JSON.stringify({ answer: '没有找到', hits: [] }) } })
  })
})
