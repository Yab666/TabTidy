import { createEngine, type Engine } from './engine.mjs'
import type { Request, Command } from './protocol'

let engine: Promise<Engine> | undefined

function execute(wasm: Engine, command: Command) {
  switch (command.type) {
    case 'index':
      wasm.rebuild(command.items)
      return wasm.size
    case 'search':
      return wasm.search(command.query, command.options)
    case 'fingerprint':
      return wasm.simhash(command.title, command.text)
    case 'compare': {
      const { original, current, title } = command
      const saved =
        original?.simhash ?? (original ? wasm.simhash(original.title, original.text) : '0000000000000000')
      const hash = wasm.simhash(current.title, current.text)
      return wasm.driftScore(saved, hash, original?.title || title, current.title, current.text)
    }
  }
}

self.onmessage = async ({ data: { id, command, url } }: MessageEvent<Request>) => {
  try {
    engine ??= fetch(url)
      .then(async (response) => {
        if (!response.ok) throw new Error('engineFailed')
        return createEngine(await response.arrayBuffer())
      })
      .catch((error) => {
        engine = undefined
        throw error
      })
    const result = execute(await engine, command)
    self.postMessage({ id, result })
  } catch {
    self.postMessage({ id, error: 'engineFailed' })
  }
}
