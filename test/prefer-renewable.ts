import { describe, expect, it } from 'vitest'
import type { ServerAPI, Value } from '@signalk/server-api'
import type { PutConversion } from '../src/mappings.js'
import { VenusToSignalK } from '../src/venusToDeltas.js'

describe('Prefer Renewable Energy PUT', () => {
  it.each([
    [1, 1],
    ['1', 1],
    [true, 1],
    [0, 0],
    ['off', 0],
    [false, 0],
    [2, undefined],
    ['yes', undefined]
  ])('writes %j as %j', (requested: Value, written) => {
    let conversion: PutConversion | undefined
    const vsk = new VenusToSignalK(
      { getSelfPath: () => undefined } as unknown as ServerAPI,
      {},
      (_path, _m, converter) => {
        conversion = converter
      }
    )
    vsk.toDelta({
      path: '/Devices/0/ExtendStatus/PreferRenewableEnergy',
      senderName: 'com.victronenergy.vebus.274',
      instanceName: '274',
      value: 1
    })
    expect(conversion?.(requested, 'electrical.inverters.274.preferRenewableEnergy')).toBe(written)
  })
})
