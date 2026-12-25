type Store = 'metadata' | 'snapshots' | 'settings' | 'preview'
const stores: Store[] = ['metadata', 'snapshots', 'settings', 'preview']

export class Database {
  private connection?: Promise<IDBDatabase>
  constructor(private name = 'tabtidy-bookmarks') {}

  private open() {
    return (this.connection ??= new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(this.name, 2)
      req.onupgradeneeded = (event) => {
        if (event.oldVersion < 1) for (const store of stores) req.result.createObjectStore(store)
        if (event.oldVersion < 2) {
          req
            .transaction!.objectStore('snapshots')
            .createIndex('summary', ['created', 'id', 'count', 'reason'])
        }
      }
      req.onsuccess = () => {
        req.result.onversionchange = () => {
          req.result.close()
          this.connection = undefined
        }
        resolve(req.result)
      }
      req.onerror = () => reject(req.error)
      req.onblocked = () => reject(new Error('blocked'))
    }))
  }

  private async select<T>(store: Store, key?: IDBValidKey): Promise<T> {
    const source = (await this.open()).transaction(store).objectStore(store)
    return new Promise<T>((resolve, reject) => {
      const request = key === undefined ? source.getAll() : source.get(key)
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
  }

  get<T>(store: Store, key: IDBValidKey) {
    return this.select<T | undefined>(store, key)
  }
  all<T>(store: Store) {
    return this.select<T[]>(store)
  }

  // A key cursor does not deserialize the potentially large cached article text.
  async indexKeys<T extends IDBValidKey>(store: Store, index: string) {
    const source = (await this.open()).transaction(store).objectStore(store)
    return new Promise<T[]>((resolve, reject) => {
      const keys: T[] = []
      const request = source.index(index).openKeyCursor(null, 'prev')
      request.onsuccess = () => {
        const cursor = request.result
        if (!cursor) {
          resolve(keys)
          return
        }
        keys.push(cursor.key as T)
        cursor.continue()
      }
      request.onerror = () => reject(request.error)
    })
  }

  async removeRanges(store: Store, ranges: IDBKeyRange[]) {
    if (!ranges.length) return
    const db = await this.open()
    return new Promise<void>((resolve, reject) => {
      const tx = db.transaction(store, 'readwrite')
      const source = tx.objectStore(store)
      for (const range of ranges) source.delete(range)
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(tx.error ?? new Error('storage'))
    })
  }

  // Read and write in one transaction. Two extension pages can edit the same item.
  async change<T>(store: Store, key: IDBValidKey, edit: (previous: T | undefined) => T | undefined) {
    const db = await this.open()
    return new Promise<T | undefined>((resolve, reject) => {
      const tx = db.transaction(store, 'readwrite')
      const source = tx.objectStore(store)
      const request = source.get(key)
      let next: T | undefined
      request.onsuccess = () => {
        try {
          next = edit(request.result)
          if (next === undefined) source.delete(key)
          else source.put(next, key)
        } catch (err) {
          tx.abort()
          reject(err)
        }
      }
      tx.oncomplete = () => resolve(next)
      tx.onabort = () => reject(tx.error ?? new Error('storage'))
    })
  }
}

export const database = new Database()
