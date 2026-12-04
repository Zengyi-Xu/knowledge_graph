interface MapLike {
  has: (key: unknown) => boolean
  get: (key: unknown) => unknown
  set: (key: unknown, value: unknown) => unknown
}

const methods = {
  getOrInsert(this: MapLike, key: unknown, value: unknown) {
    if (this.has(key)) return this.get(key)
    this.set(key, value)
    return value
  },
  getOrInsertComputed(this: MapLike, key: unknown, callback: (key: unknown) => unknown) {
    const hasKey = this.has(key)
    if (typeof callback !== 'function') throw new TypeError('callback must be a function')
    if (hasKey) return this.get(key)
    const value = callback(key)
    this.set(key, value)
    return value
  },
}

for (const [name, method] of Object.entries(methods)) {
  for (const prototype of [Map.prototype, WeakMap.prototype]) {
    if (name in prototype) continue
    Object.defineProperty(prototype, name, { value: method, writable: true, configurable: true })
  }
}
