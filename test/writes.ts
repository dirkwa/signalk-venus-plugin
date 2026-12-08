import { describe, expect, it } from 'vitest'
import type { ServerAPI } from '@signalk/server-api'
import { DEFAULTS } from '../src/config.js'
import { VenusMqtt } from '../src/mqtt.js'

describe('writes without a connection', () => {
  it('report that nothing was sent over MQTT', () => {
    const mqtt = new VenusMqtt({} as ServerAPI, DEFAULTS, {
      toDelta: () => [],
      publish: () => undefined,
      hasCustomName: () => false
    })
    expect(mqtt.write('N/abc/system/0/Relay/0/State', undefined, 1)).toBe(false)
  })
})
