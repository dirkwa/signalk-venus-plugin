import { EventEmitter } from 'node:events'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Delta, Path, ServerAPI } from '@signalk/server-api'
import { DEFAULTS, type Config } from '../src/config.js'
import { VenusMqtt } from '../src/mqtt.js'
import type { Message } from '../src/venusToDeltas.js'

class FakeClient extends EventEmitter {
  options = { reconnectPeriod: 1000 }
  subscribe = vi.fn()
  publish = vi.fn()
  end = vi.fn()
}

let client: FakeClient

vi.mock('mqtt', () => ({
  default: {
    connect: () => {
      client = new FakeClient()
      return client
    }
  }
}))

const app = {
  debug: () => undefined,
  error: () => undefined,
  setPluginStatus: () => undefined,
  setPluginError: () => undefined
} as unknown as ServerAPI

const config: Config = {
  ...DEFAULTS,
  installType: 'mqtt',
  MQTT: { host: 'venus.local' },
  pollInterval: -1,
  useDeviceNames: false,
  ignoreNonVictronN2k: false
}

function toDelta(m: Message): Delta[] {
  return [
    { updates: [{ values: [{ path: `x.${m.senderName}${m.path}` as Path, value: m.value }] }] }
  ]
}

function receive(topic: string, value: unknown) {
  client.emit('message', topic, Buffer.from(JSON.stringify({ value })))
}

function values(published: Delta[]) {
  return published.flatMap((delta) =>
    delta.updates.flatMap((update) => ('values' in update ? update.values : []))
  )
}

function startMqtt(options: Config, published: Delta[], hasCustomName = false) {
  const venus = new VenusMqtt(app, options, {
    toDelta,
    publish: (delta) => published.push(delta),
    hasCustomName: () => hasCustomName
  })
  venus.start()
  receive('N/abc/system/0/Serial', 'abc')
  return venus
}

describe('VenusMqtt', () => {
  let published: Delta[]

  beforeEach(() => {
    published = []
    new VenusMqtt(app, config, {
      toDelta,
      publish: (delta) => published.push(delta),
      hasCustomName: () => false
    }).start()
    receive('N/abc/system/0/Serial', 'abc')
  })

  function values() {
    return published.flatMap((delta) =>
      delta.updates.flatMap((update) => ('values' in update ? update.values : []))
    )
  }

  it.each([
    ['Mgmt/ProcessName', 'signalk-virtual-device'],
    ['Serial', 'SK-SIGNALK-0001'],
    ['ProductName', 'SignalK Virtual Battery']
  ])('ignores a device whose %s marks it virtual', (leaf, mark) => {
    receive('N/abc/battery/100/Dc/0/Voltage', 12.6)
    receive(`N/abc/battery/100/${leaf}`, mark)
    receive('N/abc/battery/100/Dc/0/Current', 3)

    expect(values()).toEqual([
      { path: 'x.com.victronenergy.battery.100/Dc/0/Voltage', value: 12.6 },
      { path: 'x.com.victronenergy.battery.100/Dc/0/Voltage', value: null }
    ])
  })

  it('keeps reading the real devices', () => {
    receive('N/abc/battery/100/ProductName', 'SignalK Virtual Battery')
    receive('N/abc/battery/512/ProductName', 'SmartShunt 500A/50mV')
    receive('N/abc/battery/512/Dc/0/Voltage', 12.6)

    expect(values()).toEqual([
      { path: 'x.com.victronenergy.battery.512/ProductName', value: 'SmartShunt 500A/50mV' },
      { path: 'x.com.victronenergy.battery.512/Dc/0/Voltage', value: 12.6 }
    ])
  })
})

describe('VenusMqtt with non-Victron NMEA 2000 devices ignored', () => {
  let published: Delta[]
  let venus: VenusMqtt

  beforeEach(() => {
    vi.useFakeTimers()
    published = []
    venus = startMqtt({ ...config, ignoreNonVictronN2k: true }, published)
    return () => {
      venus.stop()
      vi.useRealTimers()
    }
  })

  it('drops a device with another manufacturer code, also what came before it', () => {
    receive('N/abc/solarcharger/20/Yield/Power', 50)
    receive('N/abc/solarcharger/20/Mgmt/N2kManufacturerCode', 135)
    receive('N/abc/solarcharger/20/Pv/V', 30)
    vi.advanceTimersByTime(20_000)

    expect(values(published)).toEqual([])
  })

  it('replays a Victron device once its code arrives', () => {
    receive('N/abc/solarcharger/21/Yield/Power', 50)
    expect(values(published)).toEqual([])
    receive('N/abc/solarcharger/21/Mgmt/N2kManufacturerCode', 358)
    receive('N/abc/solarcharger/21/Pv/V', 0.1)

    expect(values(published).map((v) => v.path)).toEqual([
      'x.com.victronenergy.solarcharger.21/Yield/Power',
      'x.com.victronenergy.solarcharger.21/Mgmt/N2kManufacturerCode',
      'x.com.victronenergy.solarcharger.21/Pv/V'
    ])
  })

  it('releases devices without a code when the full publish completes', () => {
    receive('N/abc/battery/512/Dc/0/Voltage', 12.6)
    receive('N/abc/full_publish_completed', 'x')

    expect(values(published).filter((v) => v.path.includes('battery'))).toEqual([
      { path: 'x.com.victronenergy.battery.512/Dc/0/Voltage', value: 12.6 }
    ])
  })

  it('withdraws a released device that turns out to be from another maker', () => {
    receive('N/abc/battery/512/Dc/0/Voltage', 12.6)
    receive('N/abc/full_publish_completed', 'x')
    receive('N/abc/battery/512/Mgmt/N2kManufacturerCode', 135)
    receive('N/abc/battery/512/Dc/0/Current', 3)

    expect(values(published).filter((v) => v.path.includes('battery'))).toEqual([
      { path: 'x.com.victronenergy.battery.512/Dc/0/Voltage', value: 12.6 },
      { path: 'x.com.victronenergy.battery.512/Dc/0/Voltage', value: null }
    ])
  })

  it('does not replay a held value whose topic went offline', () => {
    receive('N/abc/battery/512/Dc/0/Voltage', 12.6)
    client.emit('message', 'N/abc/battery/512/Dc/0/Voltage', Buffer.alloc(0))
    receive('N/abc/battery/512/Mgmt/N2kManufacturerCode', 358)

    expect(values(published).map((v) => v.path)).toEqual([
      'x.com.victronenergy.battery.512/Mgmt/N2kManufacturerCode'
    ])
  })

  it('releases devices without a code after a while on older Venus OS', () => {
    receive('N/abc/battery/512/Dc/0/Voltage', 12.6)
    vi.advanceTimersByTime(9_000)
    expect(values(published)).toEqual([])
    vi.advanceTimersByTime(1_000)

    expect(values(published)).toEqual([
      { path: 'x.com.victronenergy.battery.512/Dc/0/Voltage', value: 12.6 }
    ])
  })
})

describe('VenusMqtt holding devices while their names are asked for', () => {
  it('counts the custom name wait from the first held message', () => {
    vi.useFakeTimers()
    const published: Delta[] = []
    const venus = startMqtt(
      { ...config, ignoreNonVictronN2k: true, useDeviceNames: true },
      published,
      true
    )
    receive('N/abc/battery/512/Dc/0/Voltage', 12.6)
    vi.advanceTimersByTime(10_100)
    receive('N/abc/battery/512/Dc/0/Voltage', 12.7)

    expect(values(published)).toEqual([
      { path: 'x.com.victronenergy.battery.512/Dc/0/Voltage', value: 12.7 }
    ])
    venus.stop()
    vi.useRealTimers()
  })

  it('names a held device by the name that was held with it', () => {
    vi.useFakeTimers()
    const published: Delta[] = []
    const venus = startMqtt(
      { ...config, ignoreNonVictronN2k: true, useDeviceNames: true },
      published,
      true
    )
    receive('N/abc/battery/512/Dc/0/Voltage', 12.6)
    vi.advanceTimersByTime(1_000)
    receive('N/abc/battery/512/CustomName', 'House')
    // the full publish ends after the name wait, but before the hold timer
    vi.setSystemTime(Date.now() + 9_500)
    receive('N/abc/full_publish_completed', 'x')

    expect(venus['instanceName']('com.victronenergy.battery.512', '512')).toBe('house')
    venus.stop()
    vi.useRealTimers()
  })
})
