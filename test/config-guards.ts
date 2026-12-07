import { describe, expect, it, vi } from 'vitest'
import type { ServerAPI, Value } from '@signalk/server-api'
import type { Config } from '../src/config.js'
import type { PutConversion } from '../src/mappings.js'
import { VenusToSignalK } from '../src/venusToDeltas.js'

function appWithErrors() {
  const error = vi.fn()
  return { app: { getSelfPath: () => undefined, error } as unknown as ServerAPI, error }
}

function values(vsk: VenusToSignalK, path: string, senderName: string, value: Value) {
  return vsk
    .toDelta({ path, senderName, instanceName: '0', value })
    .flatMap((delta) =>
      delta.updates.flatMap((update) => ('values' in update ? update.values : []))
    )
}

describe('stored custom mappings', () => {
  it('that are not a list are skipped with an error', () => {
    const { app, error } = appWithErrors()
    const options = { customMappings: { venusPath: '/X' } } as unknown as Partial<Config>
    expect(() => new VenusToSignalK(app, options, () => undefined)).not.toThrow()
    expect(error).toHaveBeenCalledWith('customMappings skipped: must be a list')
  })

  it('skip null entries and keep the valid ones', () => {
    const { app, error } = appWithErrors()
    const options = {
      customMappings: [null, { venusPath: '/Custom/Value', signalkPath: 'custom.value' }]
    } as unknown as Partial<Config>
    const vsk = new VenusToSignalK(app, options, () => undefined)
    expect(error).toHaveBeenCalledWith('customMappings[0] skipped: not a mapping')
    expect(values(vsk, '/Custom/Value', 'com.victronenergy.system', 4)).toEqual([
      { path: 'custom.value', value: 4 }
    ])
  })

  it('with an unknown conversion are skipped instead of publishing raw values', () => {
    const { app, error } = appWithErrors()
    const options = {
      customMappings: [
        { venusPath: '/Custom/Temp', signalkPath: 'custom.temp', conversion: 'celsiusToKelvinX' }
      ]
    } as unknown as Partial<Config>
    const vsk = new VenusToSignalK(app, options, () => undefined)
    expect(error).toHaveBeenCalledWith(
      'customMappings[0] skipped: unsupported conversion "celsiusToKelvinX"'
    )
    expect(values(vsk, '/Custom/Temp', 'com.victronenergy.system', 20)).toEqual([])
  })
})

describe('relay PUTs', () => {
  it.each([
    [1, 1],
    [true, 1],
    ['1', 1],
    ['on', 1],
    [0, 0],
    [false, 0],
    ['0', 0],
    ['off', 0]
  ])('write %j as %i', (requested, written) => {
    const conversions: Record<string, PutConversion | undefined> = {}
    const vsk = new VenusToSignalK(
      { getSelfPath: () => undefined } as unknown as ServerAPI,
      {},
      (path, _m, conversion) => {
        conversions[path] = conversion
      }
    )
    vsk.toDelta({
      path: '/Relay/0/State',
      senderName: 'com.victronenergy.system',
      instanceName: '0',
      value: 0
    })
    const conversion = conversions['electrical.switches.venus-0.state']
    expect(conversion?.(requested, 'electrical.switches.venus-0.state')).toBe(written)
  })
})

describe('messages without a device instance', () => {
  it('skip the mappings that need one', () => {
    const vsk = new VenusToSignalK(
      { getSelfPath: () => undefined } as unknown as ServerAPI,
      {
        customMappings: [
          {
            venusPath: '/Vrm/TimeLastContact',
            signalkPath: 'electrical.loggers.${instanceName}.lastContact'
          }
        ]
      },
      () => undefined
    )
    const deltas = vsk.toDelta({
      path: '/Vrm/TimeLastContact',
      senderName: 'com.victronenergy.logger',
      value: 1700000000
    })
    expect(deltas).toEqual([])
  })
})

describe('stored custom mapping fields', () => {
  it.each([
    [{ venusPath: '/Dc/0/Voltage', signalkPath: 42 }, 'signalkPath is required'],
    [{ venusPath: 7, signalkPath: 'custom.voltage' }, 'venusPath is required'],
    [
      {
        venusPath: '/Dc/0/Voltage',
        signalkPath: 'custom.voltage',
        senderFilter: 'com.victronenergy.battery.1',
        senderMatchMode: 'excat'
      },
      'invalid senderMatchMode "excat"'
    ]
  ])('%j is skipped', (entry, reason) => {
    const { app, error } = appWithErrors()
    const vsk = new VenusToSignalK(
      app,
      { customMappings: [entry] } as unknown as Partial<Config>,
      () => undefined
    )
    expect(error).toHaveBeenCalledWith(expect.stringContaining(reason))
    expect(values(vsk, '/Dc/0/Voltage', 'com.victronenergy.battery.10', 12.5)).not.toContainEqual(
      expect.objectContaining({ path: 'custom.voltage' })
    )
  })
})
