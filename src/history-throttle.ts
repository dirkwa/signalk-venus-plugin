import type { Delta, Value } from '@signalk/server-api'

/**
 * Venus republishes every value on each keepalive and the plugin resends
 * values to keep them fresh, but a charger's daily history changes only as
 * today's totals grow and when the days move on at midnight. Its paths go
 * out when they change, and otherwise once per refresh interval, so a
 * client still sees them as current.
 */
export const HISTORY_REFRESH_MS = 60 * 60 * 1000

const HISTORY_PATH = /\.history\.daily\.\d+\./

interface Sent {
  value: string
  time: number
}

export class HistoryThrottle {
  private readonly sent = new Map<string, Sent>()

  constructor(
    private readonly refreshMs = HISTORY_REFRESH_MS,
    private readonly now: () => number = Date.now
  ) {}

  /** The delta without the history values that need not go out again; undefined when nothing is left. */
  filter(delta: Delta): Delta | undefined {
    let dropped = 0
    const updates = delta.updates.map((update) => {
      if (!('values' in update)) {
        return update
      }
      const values = update.values.filter((pv) => this.due(pv.path, pv.value))
      dropped += update.values.length - values.length
      return { ...update, values }
    })
    if (dropped === 0) {
      return delta
    }
    const left = updates.filter((update) => !('values' in update) || update.values.length > 0)
    return left.length > 0 ? { ...delta, updates: left } : undefined
  }

  clear() {
    this.sent.clear()
  }

  private due(path: string, value: Value) {
    if (!HISTORY_PATH.test(path)) {
      return true
    }
    const serialized = JSON.stringify(value)
    const time = this.now()
    const last = this.sent.get(path)
    if (last?.value === serialized && time - last.time < this.refreshMs) {
      return false
    }
    this.sent.set(path, { value: serialized, time })
    return true
  }
}
