import { describe, expect, it } from 'vitest'
import type { Delta, Path, Value } from '@signalk/server-api'
import { HistoryThrottle } from '../src/history-throttle.js'

const DAY = 'electrical.solar.288.history.daily.3.yield'
const LIVE = 'electrical.solar.288.panelPower'

const delta = (...values: [string, Value][]): Delta => ({
  updates: [{ values: values.map(([path, value]) => ({ path: path as Path, value })) }]
})

function throttle() {
  let now = 0
  const t = new HistoryThrottle(1000, () => now)
  return { t, advance: (ms: number) => (now += ms) }
}

describe('history throttle', () => {
  it('lets a history value through once until it changes', () => {
    const { t } = throttle()
    expect(t.filter(delta([DAY, 100]))).toEqual(delta([DAY, 100]))
    expect(t.filter(delta([DAY, 100]))).toBeUndefined()
    expect(t.filter(delta([DAY, 200]))).toEqual(delta([DAY, 200]))
  })

  it('sends an unchanged history value again after the refresh interval', () => {
    const { t, advance } = throttle()
    t.filter(delta([DAY, 100]))
    advance(999)
    expect(t.filter(delta([DAY, 100]))).toBeUndefined()
    advance(1)
    expect(t.filter(delta([DAY, 100]))).toEqual(delta([DAY, 100]))
  })

  it('never holds back other paths', () => {
    const { t } = throttle()
    t.filter(delta([LIVE, 5]))
    expect(t.filter(delta([LIVE, 5]))).toEqual(delta([LIVE, 5]))
  })

  it('keeps the other values and the meta of a delta', () => {
    const { t } = throttle()
    t.filter(delta([DAY, 100]))
    const mixed: Delta = {
      updates: [
        {
          values: [
            { path: DAY as Path, value: 100 },
            { path: LIVE as Path, value: 5 }
          ]
        },
        { meta: [{ path: DAY as Path, value: { units: 'J' } }] }
      ]
    }
    expect(t.filter(mixed)).toEqual({
      updates: [
        { values: [{ path: LIVE as Path, value: 5 }] },
        { meta: [{ path: DAY as Path, value: { units: 'J' } }] }
      ]
    })
  })

  it('sends everything again after clear', () => {
    const { t } = throttle()
    t.filter(delta([DAY, 100]))
    t.clear()
    expect(t.filter(delta([DAY, 100]))).toEqual(delta([DAY, 100]))
  })
})
