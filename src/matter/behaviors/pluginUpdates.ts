/**
 * Tells a change a plugin reported apart from a change somebody asked for.
 *
 * Fan control and the thermostat have no command for "set the fan mode" or
 * "set the setpoint": a controller writes the attribute, and the Homebridge
 * behavior reacts to the change by calling the plugin's handler. A plugin
 * reporting what its device already did (updateAccessoryState) writes the same
 * attribute, and matter.js raises the same change event. Calling the handler
 * then would tell the plugin to set its device to the value the device just
 * reported.
 *
 * So StateManager notes the values a plugin is writing, and the behaviors ask
 * here before they call a handler. A note is used once, by the change event it
 * was made for; that event may arrive late (a reaction waits for an earlier
 * one to finish), so a note is not dropped on a timer.
 *
 * There can be more than one note for an attribute: two writes can be on their
 * way before the change event of the first is handled. Each keeps its own
 * note. With one note per attribute the second write replaced the note of the
 * first, whose change event then looked like a request and called the handler.
 *
 * A light module on purpose: it imports nothing from matter.js.
 */

/** The attributes whose change calls a plugin handler, per cluster. */
export const HANDLED_ATTRIBUTES: Readonly<Record<string, readonly string[]>> = {
  fanControl: ['fanMode', 'percentSetting'],
  thermostat: [
    'systemMode',
    'occupiedHeatingSetpoint',
    'occupiedCoolingSetpoint',
    'unoccupiedHeatingSetpoint',
    'unoccupiedCoolingSetpoint',
  ],
}

/** The noted values per endpoint and attribute (`fanControl.fanMode`), oldest first. */
const pluginUpdates = new WeakMap<object, Map<string, unknown[]>>()

/** Take one note of this value away: the oldest one, or the newest one. */
function dropNote(endpoint: object, key: string, value: unknown, newest: boolean): boolean {
  const updates = pluginUpdates.get(endpoint)
  const values = updates?.get(key)
  if (!updates || !values) {
    return false
  }
  const index = newest
    ? values.findLastIndex(noted => Object.is(noted, value))
    : values.findIndex(noted => Object.is(noted, value))
  if (index === -1) {
    return false
  }
  values.splice(index, 1)
  if (values.length === 0) {
    updates.delete(key)
  }
  return true
}

/**
 * Note the values a plugin is about to write to an endpoint. Only attributes
 * that call a handler and whose value really changes are noted, as no change
 * event follows for the others.
 *
 * @returns the noted attributes and their values, for forgetPluginUpdate()
 */
export function notePluginUpdate(endpoint: object, cluster: string, attributes: Record<string, unknown>, current: Record<string, unknown> | undefined): Record<string, unknown> {
  const noted: Record<string, unknown> = {}
  for (const attribute of HANDLED_ATTRIBUTES[cluster] ?? []) {
    if (!(attribute in attributes) || Object.is(attributes[attribute], current?.[attribute])) {
      continue
    }
    let updates = pluginUpdates.get(endpoint)
    if (!updates) {
      updates = new Map()
      pluginUpdates.set(endpoint, updates)
    }
    const key = `${cluster}.${attribute}`
    const values = updates.get(key)
    if (values) {
      values.push(attributes[attribute])
    } else {
      updates.set(key, [attributes[attribute]])
    }
    noted[attribute] = attributes[attribute]
  }
  return noted
}

/**
 * Drop notes again, for a write that failed (no change event will come).
 * `noted` is what notePluginUpdate() returned for that write.
 */
export function forgetPluginUpdate(endpoint: object, cluster: string, noted: Record<string, unknown>): void {
  for (const [attribute, value] of Object.entries(noted)) {
    dropNote(endpoint, `${cluster}.${attribute}`, value, true)
  }
}

/**
 * Whether this change is one a plugin reported. Uses up one note, so the next
 * change to the same value counts as asked for again.
 */
export function isPluginUpdate(endpoint: object, cluster: string, attribute: string, value: unknown): boolean {
  return dropNote(endpoint, `${cluster}.${attribute}`, value, false)
}
