/**
 * Identify Cluster Behavior
 *
 * Handles identify commands (e.g., flash LED, beep sound)
 */

import type { Identify } from '@matter/main/clusters'

import { IdentifyServer } from '@matter/main/behaviors/identify'

import { Logger } from '../../logger.js'
import { registryOf } from './EndpointContext.js'
import { lockStateForWrite } from './stateLock.js'

const log = Logger.withPrefix('Matter/Identify')

/**
 * How close to its planned end an identify may stop and still count as having
 * run its course. matter.js counts the time down once a second.
 */
const ON_TIME_MS = 1500

/** What the Identify server keeps between commands, besides what matter.js keeps */
class HomebridgeIdentifyInternal extends IdentifyServer.Internal {
  /** When the identify the plugin was last told about is due to end, or undefined when none is running */
  identifyEndsAt?: number

  /** Whether the endpoint is closing, when a stop is not passed on */
  closing = false
}

/**
 * Custom Identify Server that calls plugin handlers
 */
export class HomebridgeIdentifyServer extends IdentifyServer {
  static override readonly Internal = HomebridgeIdentifyInternal
  declare protected internal: HomebridgeIdentifyInternal

  override initialize(): void {
    super.initialize()

    // Since matter.js 0.18.2, a Stop or Finish effect (or any other effect)
    // sent while the device identifies ends the identify in matter.js alone:
    // the effect no longer reaches the plugin. The plugin started identifying
    // for a set time, so it is told to stop instead.
    this.reactTo(this.events.stopIdentifying, this.#tellPluginOfEarlyStop, { offline: true })

    // matter.js raises this event for the TriggerEffect command (blink,
    // breathe and so on), which lights and plugs must offer. It is the hook
    // matter.js gives for it: overriding the command itself would make every
    // endpoint offer the command, also where it is optional.
    this.reactTo(this.events.effectTriggered, this.#tellPluginOfEffect, { offline: true })
  }

  /**
   * Pass an identify effect on to the plugin's `triggerEffect` handler. The
   * command has been answered by then, so a handler that fails is logged.
   */
  async #tellPluginOfEffect(effect: Identify.TriggerEffectRequest): Promise<void> {
    try {
      await registryOf(this.endpoint).executeHandler(this.endpoint.id, 'identify', 'triggerEffect', effect)
    } catch (error) {
      log.warn(`The triggerEffect handler of ${this.endpoint.id} failed:`, error)
    }
  }

  /**
   * Tell the plugin to stop identifying when matter.js ended an identify before
   * its time was up, with the same identify request (time 0) a controller sends
   * to stop one. Not at the planned end, which the plugin times itself, nor for
   * an identify the plugin was already told to stop, nor while the endpoint
   * closes.
   */
  async #tellPluginOfEarlyStop(): Promise<void> {
    const endsAt = this.internal.identifyEndsAt
    this.internal.identifyEndsAt = undefined
    if (endsAt === undefined || this.internal.closing || endsAt - Date.now() < ON_TIME_MS) {
      return
    }
    try {
      await registryOf(this.endpoint).executeHandler(this.endpoint.id, 'identify', 'identify', { identifyTime: 0 })
    } catch (error) {
      log.warn(`The identify handler of ${this.endpoint.id} failed to stop identifying:`, error)
    }
  }

  override async [Symbol.asyncDispose](): Promise<void> {
    this.internal.closing = true
    await super[Symbol.asyncDispose]()
  }

  override async identify(request: Identify.IdentifyRequest): Promise<void> {
    const endpointId = this.endpoint.id
    const registry = registryOf(this.endpoint)

    // Execute user handler
    const handled = await registry.executeHandler(endpointId, 'identify', 'identify', request)
    await lockStateForWrite(this)

    // When the plugin's identify is due to end, so an earlier stop can be passed on
    this.internal.identifyEndsAt = handled && request.identifyTime > 0
      ? Date.now() + request.identifyTime * 1000
      : undefined

    // Only reached if handler succeeded - call base implementation
    return await super.identify(request)
  }
}
