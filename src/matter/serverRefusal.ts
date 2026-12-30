/**
 * Registrations that Homebridge refuses because of its own Matter server.
 *
 * When the server failed to start, or matter.js shut it down, every registration for the bridge is
 * refused. That is not a mistake of the plugin, so it must not end Homebridge when the plugin does
 * not handle the error. Such an error is marked here, and recognised where an error that nobody
 * handled arrives: in cli.ts for the main bridge, in childBridgeFork.ts for a child bridge.
 *
 * It is a mark, and not an error class, so that a plugin which does handle the error gets the same
 * plain Error as before. An error the plugin made itself never has the mark, whatever its text.
 *
 * Core files import this module at start-up: it must never import `@matter/*`.
 */

import { Logger } from '../logger.js'

const refusals = new WeakSet<Error>()

/** Mark an error as a refusal that is caused by Homebridge's own Matter server. */
export function markServerRefusal(error: Error): Error {
  refusals.add(error)
  return error
}

/**
 * Whether an error that nobody handled is such a refusal, straight from the promise of the call.
 *
 * Only a rejection counts. A plugin that catches the refusal and throws it again outside a promise
 * has made its own choice, and has interrupted other code with it: that ends the process as before.
 *
 * @param error - what was thrown or rejected with
 * @param origin - the second argument of Node.js's `uncaughtException` event
 */
export function isUnhandledServerRefusal(error: unknown, origin: string): error is Error {
  return origin === 'unhandledRejection' && error instanceof Error && refusals.has(error)
}

/** Say in plain words what happened, in place of ending the process. */
export function logUnhandledServerRefusal(error: Error): void {
  Logger.internal.error(`${error.message} The plugin did not handle this error, so its own code stopped at this step. Homebridge keeps running.`)
}
