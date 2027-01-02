import { describe, expect, it } from 'vitest'

import { forgetPluginUpdate, isPluginUpdate, notePluginUpdate } from './pluginUpdates.js'

describe('pluginUpdates', () => {
  it('notes only the attributes that call a handler and that really change', () => {
    const endpoint = {}

    const noted = notePluginUpdate(endpoint, 'fanControl', { fanMode: 3, percentSetting: 40, percentCurrent: 40 }, { fanMode: 0, percentSetting: 40 })

    expect(noted).toEqual({ fanMode: 3 })
    expect(isPluginUpdate(endpoint, 'fanControl', 'percentSetting', 40)).toBe(false)
    expect(isPluginUpdate(endpoint, 'fanControl', 'fanMode', 3)).toBe(true)
  })

  it('uses a note once', () => {
    const endpoint = {}
    notePluginUpdate(endpoint, 'fanControl', { fanMode: 3 }, { fanMode: 0 })

    expect(isPluginUpdate(endpoint, 'fanControl', 'fanMode', 3)).toBe(true)
    expect(isPluginUpdate(endpoint, 'fanControl', 'fanMode', 3)).toBe(false)
  })

  it('does not take a change to another value for the noted one', () => {
    const endpoint = {}
    notePluginUpdate(endpoint, 'fanControl', { fanMode: 3 }, { fanMode: 0 })

    expect(isPluginUpdate(endpoint, 'fanControl', 'fanMode', 1)).toBe(false)
    expect(isPluginUpdate(endpoint, 'fanControl', 'fanMode', 3)).toBe(true)
  })

  it('keeps the note of a first write when a second write to the same attribute is noted', () => {
    const endpoint = {}
    notePluginUpdate(endpoint, 'fanControl', { fanMode: 0 }, { fanMode: 1 })
    notePluginUpdate(endpoint, 'fanControl', { fanMode: 1 }, { fanMode: 3 })

    // the change events come in the order of the writes
    expect(isPluginUpdate(endpoint, 'fanControl', 'fanMode', 0)).toBe(true)
    expect(isPluginUpdate(endpoint, 'fanControl', 'fanMode', 1)).toBe(true)
    expect(isPluginUpdate(endpoint, 'fanControl', 'fanMode', 0)).toBe(false)
  })

  it('forgets the note of a write that failed, and leaves the other notes', () => {
    const endpoint = {}
    notePluginUpdate(endpoint, 'thermostat', { systemMode: 4 }, { systemMode: 0 })
    const noted = notePluginUpdate(endpoint, 'thermostat', { systemMode: 3, occupiedHeatingSetpoint: 2100 }, { systemMode: 4, occupiedHeatingSetpoint: 2000 })

    forgetPluginUpdate(endpoint, 'thermostat', noted)

    expect(isPluginUpdate(endpoint, 'thermostat', 'systemMode', 3)).toBe(false)
    expect(isPluginUpdate(endpoint, 'thermostat', 'occupiedHeatingSetpoint', 2100)).toBe(false)
    expect(isPluginUpdate(endpoint, 'thermostat', 'systemMode', 4)).toBe(true)
  })

  it('keeps the notes of each endpoint apart', () => {
    const one = {}
    const other = {}
    notePluginUpdate(one, 'fanControl', { fanMode: 3 }, { fanMode: 0 })

    expect(isPluginUpdate(other, 'fanControl', 'fanMode', 3)).toBe(false)
    expect(isPluginUpdate(one, 'fanControl', 'fanMode', 3)).toBe(true)
  })
})
