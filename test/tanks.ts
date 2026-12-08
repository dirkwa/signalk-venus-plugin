import { describe, expect, it } from 'vitest'
import { getFluidType } from '../src/venusToDeltas.js'

describe('getFluidType', () => {
  it.each([
    [0, 'fuel'],
    [5, 'blackWater'],
    [6, 'fuel'],
    [7, 'fuel'],
    [8, 'gas'],
    [9, 'gas'],
    [10, 'hydraulicOil'],
    [11, 'rawWater'],
    [99, 'unknown']
  ])('maps Venus fluid type %i to %s', (type, group) => {
    expect(getFluidType(type)).toBe(group)
  })
})
