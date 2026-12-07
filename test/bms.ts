import { describe, expect, it } from 'vitest'
import type { ServerAPI } from '@signalk/server-api'
import { VenusToSignalK } from '../src/venusToDeltas.js'

describe('BMS limits', () => {
  it.each([
    ['/Info/MaxChargeVoltage', 56.8, 'electrical.batteries.512.bms.maxChargeVoltage', 'V', 'CVL'],
    ['/Info/MaxChargeCurrent', 100, 'electrical.batteries.512.bms.maxChargeCurrent', 'A', 'CCL'],
    [
      '/Info/MaxDischargeCurrent',
      150,
      'electrical.batteries.512.bms.maxDischargeCurrent',
      'A',
      'DCL'
    ]
  ])('maps %s', (venusPath, value, path, units, displayName) => {
    const vsk = new VenusToSignalK(
      { getSelfPath: () => undefined } as unknown as ServerAPI,
      {},
      () => undefined
    )
    const deltas = vsk.toDelta({
      path: venusPath,
      senderName: 'com.victronenergy.battery.socketcan_can1',
      instanceName: '512',
      value
    })
    const updates = deltas.flatMap((delta) => delta.updates)
    expect(updates).toContainEqual({
      meta: [{ path, value: expect.objectContaining({ units, displayName }) as unknown }]
    })
    expect(updates).toContainEqual(expect.objectContaining({ values: [{ path, value }] }))
  })
})
