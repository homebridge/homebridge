/**
 * What `api.matter.registerPlatformAccessories()` tells a plugin about an
 * accessory that was not registered.
 */

import type { MatterRegistrationFailure } from '../api.js'
import type { MatterAccessory } from './types.js'

import { describeError } from './MatterError.js'

/** A field of an accessory that failed can be missing, or not be a text: that can be why it failed */
function textOrEmpty(value: unknown): string {
  return typeof value === 'string'
    ? value
    : ''
}

/**
 * The error that Homebridge logs, in one short line. For a value Matter does not allow, matter.js
 * names every step with the full internal path of the accessory:
 *
 * "Failed to register accessory: Behaviors have errors: Error initializing 0E0E.aggregator.<UUID>.levelControl:
 * Validating 0E0E.aggregator.<UUID>.levelControl.state.onLevel: Value 300 is above the maximum of 254"
 *
 * becomes "levelControl.onLevel: Value 300 is above the maximum of 254". Other words stay as they are.
 */
function shortReason(cause: unknown): string {
  return describeError(cause)
    .replace(/^Failed to register accessory: /, '')
    .replace(/Behaviors have errors: |Error initializing [^:]+: /g, '')
    // matter.js keeps the cause for a part out of the error: only the log has it
    .replace(/Error initializing part \S+-part-(\S+)/g, 'Error initializing part $1 (the Homebridge log says why)')
    .replace(/Validating [^:]+\.(\w+)\.state\.([^:]+: )/g, '$1.$2')
    .trim()
    // The first line says what is wrong. The lines after it, if any, are advice for the log.
    .split('\n', 1)[0]
}

/**
 * @param accessory - the accessory as the plugin gave it, which can be anything
 * @param cause - the error that Homebridge logs for it, or its text
 */
export function registrationFailure(accessory: MatterAccessory | undefined, cause: unknown): MatterRegistrationFailure {
  return {
    UUID: textOrEmpty(accessory?.UUID),
    displayName: textOrEmpty(accessory?.displayName),
    reason: shortReason(cause),
  }
}
