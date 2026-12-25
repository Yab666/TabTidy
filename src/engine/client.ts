import type { Bookmark } from '../core/tree'
import type { Options } from './engine.mjs'
import type { Command, Reply } from './protocol'

// Each readLibrary() supplies a fresh array. Row numbers only have meaning
// for that exact array, even when another revision has the same length.
export class WorkerClient {
  private serial = 0
  private worker?: Worker
  private revision?: { items: Bookmark[]; ready: Promise<boolean> }
  private jobs = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>()

  private start() {
    const worker = new Worker(new URL('./worker.ts', import.meta.url), {
      type: 'module',
      name: 'tabtidy-search',
    })
    worker.onmessage = ({ data }) => {
      const job = this.jobs.get(data.id)
      this.jobs.delete(data.id)
      if (data.error) job?.reject(new Error(data.error))
      else job?.resolve(data.result)
    }
    worker.onerror = worker.onmessageerror = () => {
      if (this.worker === worker) this.close()
    }
    return worker
  }

  private send<C extends Command>(command: C): Promise<Reply[C['type']]> {
    return new Promise((resolve, reject) => {
      const id = ++this.serial
      const url = new URL('wasm/tabtidy_engine.wasm', document.baseURI).href
      this.worker ??= this.start()
      this.worker.postMessage({ command, id, url })
      this.jobs.set(id, { resolve: (value) => resolve(value as Reply[C['type']]), reject })
    })
  }

  prepare(items: Bookmark[]) {
    if (this.revision?.items === items) return this.revision.ready
    const ready = this.send({ type: 'index', items }).then(
      (count) => count === items.length,
      () => false
    )
    this.revision = { items, ready }
    void ready.then((ok) => {
      if (!ok && this.revision?.ready === ready) this.invalidate()
    })
    return ready
  }

  async search(items: Bookmark[], query: string, options: Options) {
    // Post the index and its query in one turn, before a refresh can interleave.
    const [indexed, matches] = await Promise.all([
      this.prepare(items),
      this.send({ type: 'search', query, options }),
    ])
    if (!indexed) throw new Error('engineFailed')
    return matches
  }

  fingerprint(title: string, text: string) {
    return this.send({ type: 'fingerprint', title, text })
  }

  compare(item: Bookmark, current: NonNullable<Bookmark['info']['page']>) {
    return this.send({ type: 'compare', title: item.title, original: item.info.page, current })
  }

  invalidate() {
    this.revision = undefined
  }

  close() {
    this.invalidate()
    this.worker?.terminate()
    this.worker = undefined
    for (const job of this.jobs.values()) job.reject(new Error('engineFailed'))
    this.jobs.clear()
  }
}
