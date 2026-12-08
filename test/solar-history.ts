import { describe, expect, it } from 'vitest'
import type { ServerAPI, Value } from '@signalk/server-api'
import { VenusToSignalK } from '../src/venusToDeltas.js'

function updates(path: string, value: Value, senderName = 'com.victronenergy.solarcharger.288') {
  const vsk = new VenusToSignalK(
    { getSelfPath: () => undefined } as unknown as ServerAPI,
    {},
    () => undefined
  )
  return vsk
    .toDelta({ path, senderName, instanceName: '288', value })
    .flatMap((delta) => delta.updates)
}

describe('solar daily history', () => {
  it('publishes a day with its units', () => {
    const result = updates('/History/Daily/5/TimeInFloat', 623)
    expect(result).toContainEqual({
      meta: [
        {
          path: 'electrical.solar.288.history.daily.5.timeInFloat',
          value: expect.objectContaining({ units: 's' }) as unknown
        }
      ]
    })
    expect(result).toContainEqual(
      expect.objectContaining({
        values: [{ path: 'electrical.solar.288.history.daily.5.timeInFloat', value: 37380 }]
      })
    )
  })

  it("keeps today's yield on yieldToday and adds it to the history", () => {
    const paths = updates('/History/Daily/0/Yield', 1.5).flatMap((update) =>
      'values' in update ? update.values.map((pathValue) => pathValue.path) : []
    )
    expect(paths).toEqual([
      'electrical.solar.288.yieldToday',
      'electrical.solar.288.history.daily.0.yield'
    ])
  })

  it('leaves other senders alone', () => {
    expect(updates('/History/Daily/5/MaxPower', 300, 'com.victronenergy.dcdc.1')).toEqual([])
  })
})
