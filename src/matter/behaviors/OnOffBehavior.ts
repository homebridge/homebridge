/**
 * OnOff Cluster Behavior
 *
 * Handles on/off commands for lights, switches, and outlets
 */

import type { ActionContext } from '@matter/main'

import { OnOffServer } from '@matter/main/behaviors/on-off'

import { registryOf } from './EndpointContext.js'
import { lockStateForWrite } from './stateLock.js'

/** The transactions of level commands whose plugin handler switched the device on or off itself */
const onOffHandledByLevel = new WeakSet<object>()

/**
 * Note that the plugin's "with on/off" level handler already switched the
 * device, so the on or off that matter.js runs for the same command does not
 * call the plugin's on/off handlers.
 */
export function pluginHandledOnOff(context: ActionContext): void {
  onOffHandledByLevel.add(context.transaction)
}

export class HomebridgeOnOffServer extends OnOffServer {
  override async initialize(): Promise<void> {
    await super.initialize()

    // Report every change to this cluster, not only the ones its own on/off
    // commands made. A brightness command can turn a light on or off through
    // the LevelControl cluster's coupling, and that change is made by
    // matter.js rather than by any handler here - so without this the cache
    // and the UI would still show the old on/off state.
    this.reactTo(this.events.onOff$Changed, this.syncOnOffToCache)
  }

  /**
   * Mirror the cluster's own state into the accessory cache, whatever changed
   * it. Reading the value from the event means the cache follows what matter
   * actually committed, rather than a value predicted before the fact.
   */
  private syncOnOffToCache(onOff: boolean): void {
    registryOf(this.endpoint).syncStateToCache(this.endpoint.id, 'onOff', { onOff })
  }

  /**
   * Handle 'on' command
   */
  override async on(): Promise<void> {
    const endpointId = this.endpoint.id
    const registry = registryOf(this.endpoint)

    // Execute user handler, unless the plugin's level handler already did it
    if (!onOffHandledByLevel.has(this.context.transaction)) {
      await registry.executeHandler(endpointId, 'onOff', 'on')
      await lockStateForWrite(this)
    }

    // Only reached if handler succeeded - update Matter state
    // The cache and the UI are told by the change listener set up in
    // initialize(), once the change is made. Telling them here as well wrote
    // the cache and notified the UI twice for each command.
    await super.on()
  }

  /**
   * Handle 'off' command
   */
  override async off(): Promise<void> {
    const endpointId = this.endpoint.id
    const registry = registryOf(this.endpoint)

    // Execute user handler, unless the plugin's level handler already did it
    if (!onOffHandledByLevel.has(this.context.transaction)) {
      await registry.executeHandler(endpointId, 'onOff', 'off')
      await lockStateForWrite(this)
    }

    // Only reached if handler succeeded - update Matter state
    // The cache and the UI are told by the change listener set up in
    // initialize(), once the change is made. Telling them here as well wrote
    // the cache and notified the UI twice for each command.
    await super.off()
  }

  /**
   * Handle 'toggle' command
   */
  override async toggle(): Promise<void> {
    const endpointId = this.endpoint.id
    const registry = registryOf(this.endpoint)

    // A toggle handler is optional. matter.js's toggle() calls on() or off(),
    // which are the overrides above, so with no toggle handler the plugin's on
    // or off handler does the work.
    if (!registry.getHandler(endpointId, 'onOff', 'toggle')) {
      return super.toggle()
    }

    // Execute user handler
    await registry.executeHandler(endpointId, 'onOff', 'toggle')
    await lockStateForWrite(this)

    // Only reached if handler succeeded - update Matter state. Not through
    // super.toggle(): it would come back through the on() / off() overrides
    // and call the plugin a second time. super.on() and super.off() are
    // matter.js's own, and keep its extra work (timed on, scene control).
    // The change listener set up in initialize() tells the cache and the UI.
    if (this.state.onOff) {
      await super.off()
    } else {
      await super.on()
    }
  }
}
