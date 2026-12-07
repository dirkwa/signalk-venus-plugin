import { describe, expect, it } from 'vitest'
import type { ServerAPI } from '@signalk/server-api'
import type { Config } from '../src/config.js'
import { VenusToSignalK } from '../src/venusToDeltas.js'

const app = { getSelfPath: () => undefined } as unknown as ServerAPI

function pathsFrom(options: Partial<Config>, senderName: string) {
  const vsk = new VenusToSignalK(app, options, () => undefined)
  const messages: [string, number][] = [
    ['/Position/Latitude', 52.1],
    ['/Position/Longitude', 5.2],
    ['/Course', 90],
    ['/Speed', 3],
    ['/Fix', 1],
    ['/NrOfSatellites', 9]
  ]
  return messages.flatMap(([path, value]) =>
    vsk
      .toDelta({ path, senderName, value, instanceName: '0' })
      .flatMap((delta) =>
        delta.updates.flatMap((update) =>
          'values' in update ? update.values.map((pathValue) => pathValue.path) : []
        )
      )
  )
}

describe('usePosition', () => {
  it('passes position, course and speed of the GPS by default', () => {
    expect(pathsFrom({}, 'com.victronenergy.gps.ve_ttyACM0')).toEqual([
      'navigation.position',
      'navigation.courseOverGroundTrue',
      'navigation.speedOverGround',
      'navigation.gnss.methodQuality',
      'navigation.gnss.satellites'
    ])
  })

  it('off, drops everything the GPS reports', () => {
    expect(pathsFrom({ usePosition: false }, 'com.victronenergy.gps.ve_ttyACM0')).toEqual([])
  })

  it('off, keeps the speed of other devices', () => {
    expect(pathsFrom({ usePosition: false }, 'com.victronenergy.motordrive.0')).toContain(
      'electrical.motordrive.0.speed'
    )
  })
})
