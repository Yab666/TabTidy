export class Batch {
  private controller = new AbortController()
  private wait?: Promise<void>
  private wake?: () => void
  get stopped() {
    return this.controller.signal.aborted
  }
  get paused() {
    return !!this.wait
  }

  pause() {
    if (!this.stopped && !this.wait)
      this.wait = new Promise((resolve) => {
        this.wake = resolve
      })
  }
  resume() {
    this.wait = undefined
    this.wake?.()
    this.wake = undefined
  }
  stop() {
    this.controller.abort()
    this.resume()
  }
  async run<T>(items: T[], action: (item: T, signal: AbortSignal) => Promise<void>, limit = 5) {
    let cursor = 0
    const worker = async () => {
      while (cursor < items.length) {
        while (this.wait) await this.wait
        if (this.stopped || cursor >= items.length) break
        try {
          await action(items[cursor++], this.controller.signal)
        } catch (e) {
          if (this.stopped) return
          this.stop()
          throw e
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(items.length, limit) }, worker))
  }
}
