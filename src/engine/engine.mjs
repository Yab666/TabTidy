// Shared ABI for the browser Worker, MCP process and benchmark runner.
// Every read creates a view after the last WASM call that can grow memory.
const fields = ['title', 'tags', 'keywords', 'summary', 'excerpt', 'body', 'url', 'path', 'note']
const reasons = [null, 'sale', 'parking', 'gambling', 'gone', 'unrelated']
const modes = { hybrid: 0, bm25: 1, vector: 2 }
const encoder = new TextEncoder()

function values({ title, url, path, info }) {
  return [
    title,
    info.tags.join(' · '),
    info.keywords.join(' · '),
    [info.summary, info.page?.title, info.page?.description].filter(Boolean).join(' '),
    info.excerpts.map((q) => q.text).join('\n'),
    info.page?.text ?? '',
    url,
    path.join(' / '),
    info.note,
  ]
}

function fingerprint(hex) {
  if (!/^[\da-f]{16}$/i.test(hex)) throw new TypeError('Invalid SimHash')
  return BigInt('0x' + hex)
}

export function resolveHit(bookmark, match) {
  const { score, source, offset } = match
  const text = values(bookmark)[fields.indexOf(source)]
  let excerpt
  if (source === 'excerpt') {
    let end = 0
    excerpt = bookmark.info.excerpts.find((q) => (end += q.text.length + 1) > offset)
  }
  let start = text.length <= 180 ? 0 : Math.max(0, offset - 40)
  if (start && /[\uDC00-\uDFFF]/.test(text[start])) start--
  let end = start + 180
  if (end < text.length && /[\uDC00-\uDFFF]/.test(text[end])) end++
  const snippet = (start ? '…' : '') + text.slice(start, end) + (end < text.length ? '…' : '')
  return { bookmark, score, source, excerpt, snippet, offset, length: match.length }
}

export async function createEngine(bytes) {
  const { instance } = await WebAssembly.instantiate(bytes)
  const api = instance.exports
  let count = 0
  function input(...parts) {
    const bytes = encoder.encode(parts.map((s) => s.replaceAll('\0', ' ')).join('\0'))
    const ptr = api.input(bytes.length)
    new Uint8Array(api.memory.buffer, ptr, bytes.length).set(bytes)
  }
  function vector(data) {
    if (data == null) return 0
    if (data.length !== 384 || !data.every(Number.isFinite))
      throw new TypeError('Expected 384 finite coordinates')
    const ptr = api.vector()
    const view = new Float32Array(api.memory.buffer, ptr, 384)
    view.set(data)
    if (!view.every(Number.isFinite) || !view.some((x) => x !== 0)) throw new TypeError('Invalid embedding')
    return 1
  }
  function reset() {
    api.reset()
    count = 0
  }
  function add(bookmark, embedding) {
    input(...values(bookmark))
    api.add(vector(embedding))
    count++
  }
  function simhash(title, text) {
    input(title, text)
    return BigInt.asUintN(64, api.simhash()).toString(16).padStart(16, '0')
  }
  function driftScore(saved, current, savedTitle, currentTitle, currentText) {
    input(savedTitle, currentTitle, currentText)
    const ptr = api.drift_score(fingerprint(saved), fingerprint(current))
    const data = new DataView(api.memory.buffer, ptr, 12)
    const reason = reasons[data.getUint32(8, true)]
    return {
      distance: data.getUint32(0, true),
      overlap: data.getFloat32(4, true),
      reason,
      suspicious: !!reason,
    }
  }
  function search(query, { limit = 16, mode = 'hybrid', embedding, mask } = {}) {
    if (!Object.hasOwn(modes, mode)) throw new TypeError('Unknown search mode')
    if (mask && mask.length !== count) throw new TypeError('Wrong filter size')
    const start = api.mask(mask ? mask.length : 0)
    if (mask) new Uint8Array(api.memory.buffer, start, count).set(mask)
    input(query)
    const size = api.search(Math.max(0, Math.min(count, limit)), modes[mode], vector(embedding))
    const ptr = api.output()
    const data = new DataView(api.memory.buffer, ptr, size * 28)
    const hits = []
    for (let i = 0; i < size * 28; i += 28) {
      hits.push({
        row: data.getUint32(i, true),
        source: fields[data.getUint32(i + 4, true)],
        offset: data.getUint32(i + 8, true),
        length: data.getUint32(i + 12, true),
        score: data.getFloat32(i + 16, true),
        bm25: data.getFloat32(i + 20, true),
        cosine: data.getFloat32(i + 24, true),
      })
    }
    return hits
  }
  return {
    get memoryBytes() {
      return api.memory.buffer.byteLength
    },
    get size() {
      return count
    },
    add,
    reset,
    search,
    simhash,
    driftScore,
    rebuild(bookmarks) {
      reset()
      for (const bookmark of bookmarks) add(bookmark)
    },
    hamming: (a, b) => api.hamming(fingerprint(a), fingerprint(b)),
    clusters(radius = 3) {
      if (!Number.isInteger(radius) || radius < 0 || radius > 3) throw new RangeError('Radius must be 0 to 3')
      const ptr = api.clusters(radius)
      const labels = new Uint32Array(api.memory.buffer, ptr, count)
      const groups = new Map()
      labels.forEach((label, i) => {
        if (label === i) return
        if (!groups.has(label)) groups.set(label, [label])
        groups.get(label).push(i)
      })
      return [...groups.values()]
    },
  }
}
