import { describe, expect, it } from 'vitest'
import type { ServerAPI } from '@signalk/server-api'
import { VenusToSignalK } from '../src/venusToDeltas.js'

describe('tank temperature', () => {
  it('goes under the tank', () => {
    const vsk = new VenusToSignalK(
      { getSelfPath: () => undefined } as unknown as ServerAPI,
      {},
      () => undefined
    )
    const deltas = vsk.toDelta({
      path: '/Temperature',
      senderName: 'com.victronenergy.tank.mopeka_d04ffcece996',
      instanceName: '24',
      fluidType: 1,
      value: 36
    })
    const values = deltas.flatMap((delta) =>
      delta.updates.flatMap((update) => ('values' in update ? update.values : []))
    )
    expect(values).toEqual([{ path: 'tanks.freshWater.24.temperature', value: 309.15 }])
  })
})
