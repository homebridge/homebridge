/**
 * What the fan and thermostat behaviors do when a plugin's attribute-change
 * handler fails.
 *
 * These handlers run as a reaction to a write that matter.js has already
 * accepted: there is no command to fail, and an error thrown from the reaction
 * never reaches the controller. Left alone, the new value stays on the
 * endpoint and every controller shows a state the device never took. So the
 * value the device holds is written back, which controllers see as the
 * attribute changing back, and the failure is logged.
 *
 * The value the device holds is not always the old value of the failed
 * change. A second write can arrive while the handler of the first one runs
 * (somebody drags a speed slider). When the first one fails, the old value of
 * the second is a value the device never took. So the value of the last change
 * that worked is remembered here, and that one is put back.
 */

import type { Endpoint } from '@matter/main'

import { Logger } from '../../logger.js'
import { forgetPluginUpdate, notePluginUpdate } from './pluginUpdates.js'
import { lockStateForWrite } from './stateLock.js'

const log = Logger.withPrefix('Matter/Behaviors')

/** The value the device is known to hold, per endpoint and attribute (`fanControl.fanMode`). */
const heldValues = new WeakMap<object, Map<string, unknown>>()

/**
 * Remember that the device holds this value: the plugin's handler took the
 * change, or the plugin reported the value itself.
 */
export function confirmChange(endpoint: object, cluster: string, attribute: string, value: unknown): void {
  let held = heldValues.get(endpoint)
  if (!held) {
    held = new Map()
    heldValues.set(endpoint, held)
  }
  held.set(`${cluster}.${attribute}`, value)
}

/**
 * Log a failed attribute-change handler and put back the value the device holds.
 *
 * Nothing is written when a newer change has taken the place of the failed
 * one: that change has its own handler call, which decides what the attribute
 * ends as. Writing over it would undo a change that may still work, and the
 * change event of that write was taken for a new request, which called the
 * handler again, without end, for a device that stayed offline.
 *
 * @param endpoint the endpoint the attribute is on
 * @param cluster the cluster name, as used in the plugin API (`fanControl`)
 * @param attribute the attribute that was changed
 * @param failedValue the value the handler could not apply
 * @param oldValue the value before the failed change, used when no change was confirmed yet
 * @param error what the handler threw
 * @returns the value the device holds, which is the one to keep in the cache
 */
export async function revertFailedChange(endpoint: Endpoint, cluster: string, attribute: string, failedValue: unknown, oldValue: unknown, error: unknown): Promise<unknown> {
  const key = `${cluster}.${attribute}`
  if (!heldValues.get(endpoint)?.has(key)) {
    confirmChange(endpoint, cluster, attribute, oldValue)
  }
  const heldValue = heldValues.get(endpoint)!.get(key)

  const message = error instanceof Error
    ? error.message
    : String(error)
  const failure = `[${endpoint.id}] The ${cluster} handler for a change of ${attribute} to ${String(failedValue)} failed`

  // The write back raises the change event again. It is not a request, so
  // note it like a state report: the handler is not called for it.
  let noted: Record<string, unknown> = {}
  try {
    const type = endpoint.behaviors.supported[cluster]
    if (!type) {
      throw new Error(`the endpoint has no ${cluster} cluster`)
    }
    // Look and write in one step, holding the state: the failed write itself
    // may not be stored yet (a setpoint's handler is called while it is made),
    // and a newer write must not slip in between the look and the write.
    const newer = await endpoint.act(async (agent) => {
      const behavior = agent.get(type)
      await lockStateForWrite(behavior)
      const state = behavior.state as Record<string, unknown>
      if (!Object.is(state[attribute], failedValue)) {
        return { value: state[attribute] }
      }
      noted = notePluginUpdate(endpoint, cluster, { [attribute]: heldValue }, { [attribute]: failedValue })
      state[attribute] = heldValue
      return undefined
    })
    if (newer) {
      log.error(`${failure}. A newer change to ${String(newer.value)} is being handled, so nothing is put back: ${message}`)
    } else {
      log.error(`${failure}, putting ${String(heldValue)} back: ${message}`)
    }
  } catch (revertError) {
    // no change event comes, so the note would be used up by a later, real request
    forgetPluginUpdate(endpoint, cluster, noted)
    log.error(`${failure}: ${message}`)
    log.error(`[${endpoint.id}] Could not put ${cluster}.${attribute} back to ${String(heldValue)}:`, revertError)
  }
  return heldValue
}
