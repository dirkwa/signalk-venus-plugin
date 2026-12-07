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
  useDeviceNames: false
}

function toDelta(m: Message): Delta[] {
  return [
    { updates: [{ values: [{ path: `x.${m.senderName}${m.path}` as Path, value: m.value }] }] }
  ]
}

function receive(topic: string, value: unknown) {
  client.emit('message', topic, Buffer.from(JSON.stringify({ value })))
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
