import { readFileSync } from 'node:fs'
import { performance } from 'node:perf_hooks'
import { createIndex } from '../src/core/search.ts'
import { createEngine } from '../src/engine/engine.mjs'
import { corpus, driftCases, random, seed, shuffle } from './corpus.mjs'

const [engineName, size] = process.argv.slice(2)
const n = Number(size)
const { items, queries } = corpus(n)
const times = []
let peak = 0
let linear = 0
let wasm

function sample() {
  peak = Math.max(peak, process.memoryUsage().heapUsed)
  if (wasm) linear = Math.max(linear, wasm.memoryBytes)
}

function metrics(entries) {
  let recall = 0
  let reciprocal = 0
  for (const { relevant, ids } of entries) {
    recall += ids.slice(0, 5).filter((id) => relevant.includes(id)).length / relevant.length
    const rank = ids.slice(0, 10).findIndex((id) => relevant.includes(id))
    if (rank >= 0) reciprocal += 1 / (rank + 1)
  }
  return { recall: recall / entries.length, mrr: reciprocal / entries.length }
}

sample()
let retrieve
const start = performance.now()
if (engineName === 'native') {
  const rows = items.map((b) => [b.id, b.title.toLowerCase(), b.url.toLowerCase()])
  retrieve = (query) => {
    const needle = query.toLowerCase()
    const hits = []
    for (const [id, title, url] of rows) {
      if (title.includes(needle) || url.includes(needle)) hits.push(id)
      if (hits.length === 10) break
    }
    return hits
  }
} else if (engineName === 'js') {
  const index = createIndex(items)
  retrieve = (query) => index(query, 10).map((hit) => hit.bookmark.id)
} else {
  wasm = await createEngine(readFileSync('public/wasm/tabtidy_engine.wasm'))
  for (const b of items) wasm.add(b)
  retrieve = (query) =>
    wasm.search(query, { limit: 10, mode: engineName }).map((match) => items[match.row].id)
}
const build = performance.now() - start
sample()
const quality = queries.map((q) => ({ ...q, ids: retrieve(q.query) }))
const next = random(seed)
for (let repeat = 0; repeat < 6; repeat++) {
  for (const entry of shuffle([...quality], next)) {
    const begin = performance.now()
    const ids = retrieve(entry.query)
    times.push(performance.now() - begin)
    if (ids.join(',') !== entry.ids.join(',')) throw new Error('Unstable ranking')
    sample()
  }
}
times.sort((a, b) => a - b)
const percentile = (p) => times[Math.ceil(p * times.length) - 1]
const result = {
  engineName,
  n,
  build,
  samples: times.length,
  ...metrics(quality),
  breakdown: Object.fromEntries(
    ['title', 'intent', 'passage', 'mixed'].map((t) => [
      t,
      metrics(quality.filter((entry) => entry.type === t)),
    ])
  ),
  p50: percentile(0.5),
  p95: percentile(0.95),
  p99: percentile(0.99),
  heap: peak / 2 ** 20,
  linear: linear / 2 ** 20,
}
if (engineName === 'hybrid') {
  const begin = performance.now()
  result.groups = wasm.clusters(3).length
  result.clusterMs = performance.now() - begin
  const stats = { tp: 0, fp: 0, tn: 0, fn: 0 }
  for (const { saved, current, suspect } of driftCases()) {
    const a = wasm.simhash(saved.title, saved.text)
    const b = wasm.simhash(current.title, current.text)
    const { suspicious } = wasm.driftScore(a, b, saved.title, current.title, current.text)
    stats[suspicious ? (suspect ? 'tp' : 'fp') : suspect ? 'fn' : 'tn']++
  }
  result.drift = stats
}
process.stdout.write(JSON.stringify(result))
