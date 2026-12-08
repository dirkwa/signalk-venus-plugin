import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ServerAPI } from '@signalk/server-api'
import { DEFAULTS } from '../src/config.js'
import { DbusListener } from '../src/dbus-listener.js'

type FakeBus = { connection: EventEmitter & { stream: { destroy: () => void } } }
const buses: FakeBus[] = []

function fakeBus(): FakeBus {
  const connection = Object.assign(new EventEmitter(), {
    stream: { setKeepAlive: () => undefined, destroy: vi.fn() }
  })
  const bus = {
    connection,
    listNames: () => undefined,
    getNameOwner: () => undefined,
    addMatch: () => undefined,
    invoke: () => undefined
  }
  buses.push(bus)
  return bus
}

vi.mock('dbus-native', () => ({
  default: { createClient: fakeBus, systemBus: fakeBus, sessionBus: fakeBus }
}))

const app = {
  debug: () => undefined,
  error: () => undefined,
  setPluginStatus: () => undefined,
  setPluginError: () => undefined
} as unknown as ServerAPI

describe('DbusListener reconnects', () => {
  let listener: DbusListener

  beforeEach(() => {
    vi.useFakeTimers()
    buses.length = 0
    listener = new DbusListener(app, () => undefined, 'tcp:host=venus.local,port=78', DEFAULTS)
  })

  afterEach(() => {
    listener.stop()
    vi.useRealTimers()
  })

  it('once for a socket that reports both error and end', () => {
    const first = buses[0]
    first?.connection.emit('error', new Error('ECONNREFUSED'))
    first?.connection.emit('end')
    vi.advanceTimersByTime(60_000)

    expect(buses).toHaveLength(2)
    expect(first?.connection.stream.destroy).toHaveBeenCalled()
  })

  it('not at all after stop', () => {
    const first = buses[0]
    listener.stop()
    first?.connection.emit('end')
    vi.advanceTimersByTime(60_000)

    expect(buses).toHaveLength(1)
  })
})
