/**
 * Base class for Matter bridge managers
 * Contains shared logic for handling Matter accessory control and state updates
 */

import type { MatterRegistrationFailure, MatterServerState } from '../api.js'
import type { PluginManager } from '../pluginManager.js'
import type { SerializedMatterAccessory } from './accessoryCache.js'
import type { InternalMatterAccessory, MatterAccessory } from './types.js'

import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import path from 'node:path'

import { Logger } from '../logger.js'
import { User } from '../user.js'
import { errorMessage } from '../util/errorMessage.js'
import { generate } from '../util/mac.js'
import { mapAttributesToCommand } from './ClusterCommandMapper.js'
import { applyDeclaredClusterFeatures } from './clusterFeatures.js'
import { registrationFailure } from './registrationResult.js'
import { MatterServer } from './server.js'
import { deviceTypeByName } from './serverHelpers.js'
import { MatterAccessoryNotOnBridgeError } from './types.js'

const log = Logger.withPrefix('Matter/BaseManager')
const COLON_RE = /:/g

/**
 * Base Matter Manager
 * Provides common functionality for both main bridge and child bridge Matter managers
 */
export abstract class BaseMatterManager {
  protected matterServer?: MatterServer
  protected readonly externalMatterServers: Map<string, MatterServer> = new Map()
  protected readonly pluginManager: PluginManager
  private readonly pendingExternalRegistrations = new Set<string>()

  // Whether the UI has state monitoring switched on, so a server made later
  // (an external accessory) can be given the same setting.
  private stateMonitoringEnabled = false

  constructor(pluginManager: PluginManager) {
    this.pluginManager = pluginManager
  }

  protected getExternalCacheOwner(): string | undefined {
    return undefined
  }

  /**
   * Whether this manager has Matter active in a form that handles plugin
   * registration/update/publish events — i.e. its API event listeners are
   * attached. The MatterAPIImpl guards use this so that a call made against a
   * bridge with no active Matter fails fast instead of emitting an event that
   * nothing handles (bridged registrations are dropped; external ones hang).
   *
   * The base implementation reflects the shared state — a bridge MatterServer
   * has been created. Subclasses override to add their mode-specific cases
   * (e.g. externalsOnly, where the bridge node never starts but external
   * accessories still publish).
   */
  hasActiveMatter(): boolean {
    return this.matterServer !== undefined
  }

  /**
   * Whether a bridge Matter server has been constructed but its node has not
   * finished starting.
   *
   * `hasActiveMatter()` becomes true as soon as the MatterServer is constructed,
   * which is BEFORE `start()` completes. Registering a bridged accessory in that
   * window is silently dropped — the bridged register event is emitted
   * fire-and-forget, and the "Matter server not started" error thrown downstream
   * is only logged, so the plugin's `registerPlatformAccessories()` still
   * resolves. Callers reject such a registration instead.
   *
   * This is deliberately distinct from externalsOnly mode, where there is no
   * bridge server at all (`matterServer` is undefined) and bridged registrations
   * are intentionally dropped by the drop stubs — that must not throw.
   */
  /**
   * Why the bridge's Matter server did not start, when it did not. Set by the
   * manager that starts it. A failed start is not "still starting": nothing
   * will finish it in this run.
   */
  protected bridgeStartFailure: string | undefined

  getBridgeStartFailure(): string | undefined {
    return this.bridgeStartFailure
  }

  /**
   * Whether the bridge's Matter server was running and matter.js then shut it
   * down by itself. Like a failed start, this is not "still starting":
   * nothing brings the server back in this run.
   */
  hasBridgeServerStopped(): boolean {
    return this.matterServer?.hasStoppedByItself() ?? false
  }

  isBridgeServerStarting(): boolean {
    // In deferOnline mode the server is deliberately built but kept offline
    // until the initial registration burst settles, so registrations MUST be
    // accepted while it is offline — otherwise they are rejected, the settle
    // signal never fires, and the node comes online with no accessories.
    if (this.matterServer?.isDeferredPreOnline()) {
      return false
    }
    return this.matterServer !== undefined && !this.matterServer.isServerRunning()
  }

  /**
   * Set by teardown() of the manager, which is where Homebridge stops the bridge's server.
   */
  protected tornDown = false

  /**
   * Set by the manager once its own set-up is complete: the port was free, the server is built, and
   * the listeners for registrations are attached. A plugin can register from then on. On a child
   * bridge the server goes on the network later, once it has the accessories (deferOnline).
   */
  protected bridgeReady = false

  /**
   * The state of the bridge's Matter server for `api.getMatterServerState()`,
   * which answers 'off' itself for a bridge that has no such server.
   */
  getBridgeServerState(): Exclude<MatterServerState, 'off'> {
    if (this.bridgeStartFailure !== undefined) {
      return 'failed'
    }
    if (this.tornDown || this.hasBridgeServerStopped()) {
      return 'stopped'
    }
    return this.bridgeReady
      ? 'ready'
      : 'starting'
  }

  /**
   * Release a Matter port previously claimed for an external accessory.
   * Subclasses override to route to the right port service (the local
   * allocator on the main bridge, or an IPC call on a child bridge).
   * Default no-op so subclasses that don't (yet) plumb release through
   * stay safe.
   */
  // eslint-disable-next-line unused-imports/no-unused-vars
  protected releaseExternalMatterPort(uniqueId: string): void {
    // overridden by subclasses
  }

  /**
   * Called when the server of an external accessory has been stopped and
   * dropped (the plugin unregistered the accessory). Subclasses override to
   * take the bridge out of the routing list the UI's requests go by.
   */
  // eslint-disable-next-line unused-imports/no-unused-vars
  protected forgetExternalMatterBridge(username: string): void {
    // overridden by subclasses
  }

  /**
   * Get an external Matter server by accessory UUID
   *
   * @param uuid - Accessory UUID
   * @returns Matter server instance or undefined if not found
   */
  public getExternalServer(uuid: string): MatterServer | undefined {
    return this.externalMatterServers.get(uuid)
  }

  /**
   * Whether this bridge has the accessory: on an external accessory's own
   * server, or on the bridge server.
   */
  ownsAccessory(uuid: string): boolean {
    return this.externalMatterServers.has(uuid) || !!this.matterServer?.getAccessoryInfo(uuid)
  }

  /**
   * Handle Matter accessory command (triggers user handlers)
   * This is for UI/external control that should invoke plugin handlers
   * Checks both external servers and bridge server
   */
  async handleTriggerCommand(uuid: string, cluster: string, attributes: Record<string, unknown>, partId?: string): Promise<void> {
    log.debug(`handleTriggerCommand: uuid=${uuid}, cluster=${cluster}, partId=${partId}`)
    // Pass objects as %j format args so JSON.stringify only runs when debug
    // is enabled (Logger.log short-circuits on level first).
    log.debug('Attributes: %j', attributes)
    log.debug(`External servers count: ${this.externalMatterServers.size}`)
    if (this.externalMatterServers.size > 0) {
      log.debug('External server UUIDs: %j', [
        ...this.externalMatterServers.keys(),
      ])
    }

    // Find the server that has the accessory first: an external accessory's
    // own server, or else the bridge server. If this bridge doesn't own the
    // UUID, throw the routing sentinel rather than letting the StateManager
    // throw a plain MatterDeviceError("Accessory ... not found or not
    // registered") — otherwise control broadcasts from the UI emit a real
    // error from every non-owner matter-enabled child bridge.
    //
    // This comes before the command mapping on purpose. The mapping throws for
    // a cluster it does not know, and a bridge that does not have the
    // accessory must answer "not mine", not report that error.
    let server = this.externalMatterServers.get(uuid)
    if (server) {
      log.debug(`Found external server for ${uuid}`)
    } else {
      if (!this.matterServer || !this.matterServer.getAccessoryInfo(uuid)) {
        log.debug(`Bridge does not own ${uuid}; signalling routing sentinel`)
        throw new MatterAccessoryNotOnBridgeError(uuid)
      }
      log.debug(`Trying matterServer for ${uuid}`)
      server = this.matterServer
    }

    // Map attributes to command using centralized mapper
    const commandMapping = mapAttributesToCommand(cluster, attributes)
    if (commandMapping) {
      log.debug('Command mapping: %j', commandMapping)
      // Explicit command invocation
      await server.triggerCommand(uuid, cluster, commandMapping.command, commandMapping.args, partId)
      // After a command, read back the current state and notify so the UI updates
      this.notifyCurrentState(server, uuid, cluster, partId)
    } else {
      log.debug('Command mapping: null (state-only update)')
      // State-only update: the change is asked for, so the plugin's change handlers are called
      await server.updateAccessoryState(uuid, cluster, attributes, partId, { callHandlers: true })
    }
  }

  /**
   * Handle Matter accessory state updates
   * Checks both external servers and bridge server
   */
  async handleUpdateAccessoryState(uuid: string, cluster: string, attributes: Record<string, unknown>, partId?: string): Promise<void> {
    // Check if this is an external accessory first
    const externalServer = this.externalMatterServers.get(uuid)
    if (externalServer) {
      await externalServer.updateAccessoryState(uuid, cluster, attributes, partId)
      return
    }

    // Otherwise, try the bridge Matter server. Same ownership check as
    // handleTriggerCommand — if this bridge doesn't own the UUID, signal
    // the routing sentinel instead of letting the StateManager throw a
    // plain "not found or not registered" MatterDeviceError that the
    // dispatcher would surface as a real error.
    if (!this.matterServer || !this.matterServer.getAccessoryInfo(uuid)) {
      throw new MatterAccessoryNotOnBridgeError(uuid)
    }
    await this.matterServer.updateAccessoryState(uuid, cluster, attributes, partId)
  }

  /**
   * Keep the server of an external accessory that has just been published.
   *
   * A server starts with monitoring off, and the UI switches it on once, for
   * the servers that exist at that moment. An external accessory published
   * after that (a plugin that publishes late, or a child bridge that restarts
   * with the accessories page open) sent the UI no state updates until the
   * page was opened again. So the server is given the setting the UI last
   * asked for.
   */
  protected addExternalMatterServer(uuid: string, server: MatterServer): void {
    this.externalMatterServers.set(uuid, server)
    if (this.stateMonitoringEnabled) {
      server.enableStateMonitoring()
    }
  }

  /**
   * Enable state monitoring on all Matter servers
   */
  enableStateMonitoring(): void {
    this.stateMonitoringEnabled = true
    this.matterServer?.enableStateMonitoring()
    for (const externalServer of this.externalMatterServers.values()) {
      externalServer.enableStateMonitoring()
    }
  }

  /**
   * After a triggerCommand completes, read back the current cluster state
   * and emit a state change notification. This ensures the UI receives
   * the updated state (e.g., currentPositionLiftPercent100ths for window
   * coverings) even if the behavior's own notification was not delivered.
   */
  private notifyCurrentState(server: MatterServer, uuid: string, cluster: string, partId?: string): void {
    const currentState = server.getAccessoryState(uuid, cluster, partId)
    if (currentState) {
      server.notifyStateChange(uuid, cluster, currentState, partId)
    }
  }

  /**
   * Disable state monitoring on all Matter servers
   */
  disableStateMonitoring(): void {
    this.stateMonitoringEnabled = false
    this.matterServer?.disableStateMonitoring()
    for (const externalServer of this.externalMatterServers.values()) {
      externalServer.disableStateMonitoring()
    }
  }

  /**
   * Restore cached Matter accessories (matching HAP pattern)
   */
  async restoreCachedAccessories(keepOrphaned: boolean): Promise<void> {
    if (!this.hasActiveMatter()) {
      return
    }
    if (!this.matterServer) {
      await this.restoreExternalCacheForPlugins()
      return
    }

    const cachedAccessories = this.matterServer.getAllCachedAccessories()
    log.debug(`Restoring ${cachedAccessories.length} cached Matter accessories`)

    for (const cachedAccessory of cachedAccessories) {
      let plugin = this.pluginManager.getPlugin(cachedAccessory.plugin)

      if (!plugin) {
        try {
          // Try to find plugin by platform name (handles plugin renames)
          plugin = this.pluginManager.getPluginByActiveDynamicPlatform(cachedAccessory.platform)

          if (plugin) {
            log.info(`When searching for the associated plugin of the Matter accessory '${cachedAccessory.displayName}' `
              + `it seems like the plugin name changed from '${cachedAccessory.plugin}' to '${
                plugin.getPluginIdentifier()}'. Plugin association is now being transformed!`)
          }
        } catch (error: unknown) {
          const errorMessage = error instanceof Error
            ? error.message
            : String(error)
          log.warn(`Could not find the associated plugin for the Matter accessory '${cachedAccessory.displayName}'. `
            + `Tried to find the plugin by the platform name but ${errorMessage}`)
        }
      }

      const platformPlugin = plugin && plugin.getActiveDynamicPlatform(cachedAccessory.platform)

      if (!platformPlugin) {
        log.warn(`Failed to find plugin to handle Matter accessory ${cachedAccessory.displayName} (plugin: ${cachedAccessory.plugin}, platform: ${cachedAccessory.platform})`)
        if (this.pluginManager.didPluginFail(cachedAccessory.plugin)) {
          // Installed, but failed in this run: not a plugin that was removed.
          // The accessory stays in the cache for when the plugin works again.
          log.warn(`Keeping the cached Matter accessory ${cachedAccessory.displayName}, as its plugin ${cachedAccessory.plugin} failed to start.`)
        } else if (!keepOrphaned) {
          log.info(`Removing orphaned Matter accessory ${cachedAccessory.displayName}`)
          this.matterServer.unregisterAccessory(cachedAccessory.uuid).catch((error) => {
            log.warn(`Failed to unregister orphaned Matter accessory ${cachedAccessory.displayName}:`, error)
          })
        }
      } else {
        // Call configureMatterAccessory if the plugin implements it
        if (platformPlugin.configureMatterAccessory) {
          log.debug(`Calling configureMatterAccessory for ${cachedAccessory.displayName}`)
          // Deserialize from cache format to MatterAccessory for plugin
          const accessory = this.deserializeMatterAccessory(cachedAccessory)
          platformPlugin.configureMatterAccessory(accessory)
        } else {
          log.debug(`Platform ${cachedAccessory.platform} does not implement configureMatterAccessory`)
        }
      }
    }
    await this.restoreExternalCacheForPlugins()
  }

  protected async publishRestoredExternalAccessory(accessory: InternalMatterAccessory): Promise<void> {
    throw new Error(`External cache publishing not implemented for ${accessory.displayName}`)
  }

  protected async attachRestoredExternalAccessory(accessory: InternalMatterAccessory): Promise<boolean> {
    const server = this.externalMatterServers.get(accessory.UUID)
    if (!server || !this.pendingExternalRegistrations.has(accessory.UUID)) {
      return false
    }
    // Reuse the existing shape reconciliation and handler registration path.
    await server.registerAccessory(accessory._associatedPlugin || 'unknown',
      accessory._associatedPlatform || 'ExternalMatter', accessory)
    this.pendingExternalRegistrations.delete(accessory.UUID)
    accessory._eventEmitter?.emit('ready', server.port)
    return true
  }

  private async restoreExternalCacheForPlugins(): Promise<void> {
    const root = User.matterPath()
    if (!existsSync(root)) {
      return
    }
    let dirs: string[]
    try {
      dirs = readdirSync(root)
    } catch {
      log.warn('Could not read external Matter cache directory; leaving storage unchanged')
      return
    }
    for (const dir of dirs) {
      if (!/^[0-9A-F]{12}$/i.test(dir)) {
        continue
      }
      const file = path.join(root, dir, 'accessories.json')
      if (!existsSync(file)) {
        continue
      }
      let displayName = dir
      let phase = 'reading metadata'
      try {
        // Old caches have no reliable bridge ownership. Let an explicit plugin
        // registration claim them rather than guessing across main/child processes.
        const ownerFile = path.join(root, dir, 'homebridge-owner.json')
        if (!existsSync(ownerFile)) {
          continue
        }
        const owner = JSON.parse(readFileSync(ownerFile, 'utf8'))
        const bridge = this.getExternalCacheOwner()
        if (!bridge || owner.bridge !== bridge) {
          continue
        }
        const entries = JSON.parse(readFileSync(file, 'utf8')) as SerializedMatterAccessory[]
        if (!Array.isArray(entries) || entries.length !== 1) {
          continue
        }
        const cached = entries[0]
        if (typeof cached?.displayName === 'string') {
          displayName = cached.displayName.replace(/[\r\n]/g, ' ')
        }
        if (owner.uuid !== cached?.uuid || owner.plugin !== cached?.plugin || owner.platform !== cached?.platform) {
          continue
        }
        if (typeof cached?.uuid !== 'string' || generate(cached.uuid).replace(COLON_RE, '').toUpperCase() !== dir.toUpperCase()) {
          continue
        }
        if (this.externalMatterServers.has(cached.uuid)) {
          continue
        }
        const plugin = this.pluginManager.getPlugin(cached.plugin)
        const platform = cached.platform && cached.platform !== 'ExternalMatter'
          ? plugin?.getActiveDynamicPlatform(cached.platform)
          : plugin?.getUniqueActiveDynamicPlatform()
        if (platform?.restoreExternalMatterAccessories !== true || !platform.configureMatterAccessory) {
          continue
        }
        const type = deviceTypeByName(cached.deviceType?.name)
        if (!type) {
          continue
        }
        const accessory = this.deserializeMatterAccessory(cached) as InternalMatterAccessory
        accessory.deviceType = applyDeclaredClusterFeatures(type, cached.deviceType?.clusterFeatures)
        accessory.features = cached.features
        accessory._declared = cached.declared
        accessory._restoredFromCache = true
        // Compose cluster behaviors before the plugin supplies its live handlers.
        accessory.handlers = Object.fromEntries([
          ...new Set([
            ...Object.keys(cached.clusters ?? {}),
            ...cached.handlerClusters ?? [],
          ]),
        ].map(name => [name, {}]))
        accessory._associatedPlugin = cached.plugin
        accessory._associatedPlatform = cached.platform
        accessory.parts = cached.parts?.map((part) => {
          const partType = deviceTypeByName(part.deviceType?.name)
          if (!partType) {
            throw new Error('Unknown cached external part type')
          }
          return {
            ...part,
            deviceType: applyDeclaredClusterFeatures(partType, part.deviceType.clusterFeatures),
            handlers: Object.fromEntries([
              ...new Set([
                ...Object.keys(part.clusters ?? {}),
                ...part.handlerClusters ?? [],
              ]),
            ].map(name => [name, {}])),
          }
        })
        phase = 'publishing the node'
        await this.publishRestoredExternalAccessory(accessory)
        this.pendingExternalRegistrations.add(cached.uuid)
        // Never deliver a phantom accessory after a failed bind/start.
        phase = 'configuring the plugin'
        platform.configureMatterAccessory(accessory)
      } catch (error) {
        log.warn(`Could not restore external Matter accessory ${displayName} while ${phase}: ${errorMessage(error)}`)
      }
    }
  }

  /**
   * Handle registration of Matter platform accessories
   * @returns the ones that were not registered
   */
  async handleRegisterPlatformAccessories(pluginIdentifier: string, platformName: string, accessories: InternalMatterAccessory[]): Promise<MatterRegistrationFailure[]> {
    if (!this.matterServer) {
      log.warn('Cannot register Matter accessories - Matter server is not running')
      return accessories.map(accessory => registrationFailure(accessory, 'The Matter server of this bridge is not running'))
    }
    // The same two warnings a HAP registration gives. With a wrong name the
    // accessories work until the next start, and are then removed as orphans:
    // the cache can not find the platform to hand them back to.
    const plugin = this.pluginManager.getPlugin(pluginIdentifier)
    if (!plugin) {
      log.warn(`A platform configured a new Matter accessory under the plugin name '${pluginIdentifier}'. However no loaded plugin could be found for the name!`)
    } else if (!plugin.getActiveDynamicPlatform(platformName)) {
      log.warn(`The plugin '${pluginIdentifier}' registered a new Matter accessory for the platform '${platformName}'. The platform couldn't be found though!`)
    }
    return this.matterServer.registerPlatformAccessories(pluginIdentifier, platformName, accessories)
  }

  /**
   * Handle updating Matter platform accessories in the cache
   * Checks both external servers and bridge server
   */
  async handleUpdatePlatformAccessories(accessories: InternalMatterAccessory[]): Promise<void> {
    const bridgeAccessories: InternalMatterAccessory[] = []

    // Route each accessory to the appropriate server
    for (const accessory of accessories) {
      const externalServer = this.externalMatterServers.get(accessory.UUID)
      if (externalServer) {
        // Update external accessory
        await externalServer.updatePlatformAccessories([accessory])
      } else {
        // Collect accessories for bridge server
        bridgeAccessories.push(accessory)
      }
    }

    // Update accessories on bridge server if any
    if (bridgeAccessories.length > 0) {
      if (!this.matterServer) {
        log.warn('Cannot update Matter platform accessories - Matter server is not running')
        return
      }
      await this.matterServer.updatePlatformAccessories(bridgeAccessories)
    }
  }

  /**
   * Handle unregistration of Matter platform accessories
   */
  async handleUnregisterPlatformAccessories(pluginIdentifier: string, platformName: string, accessories: InternalMatterAccessory[]): Promise<void> {
    if (!this.matterServer) {
      log.warn('Cannot unregister Matter accessories - Matter server is not running')
      return
    }
    await this.matterServer.unregisterPlatformAccessories(pluginIdentifier, platformName, accessories)
  }

  /**
   * Handle unregistration of external Matter accessories
   * Stops dedicated servers and cleans up storage
   */
  async handleUnregisterExternalAccessories(accessories: InternalMatterAccessory[]): Promise<void> {
    log.info(`Unregistering ${accessories.length} external Matter accessor${accessories.length === 1
      ? 'y'
      : 'ies'}`)

    for (const accessory of accessories) {
      try {
        // Check if this external server exists
        const matterServer = this.externalMatterServers.get(accessory.UUID)
        if (!matterServer) {
          log.warn(`External Matter accessory ${accessory.displayName} (${accessory.UUID}) is not registered`)
          continue
        }

        log.info(`Stopping external Matter server for ${accessory.displayName ?? accessory.UUID}`)

        // Stop the Matter server. stop() now rejects when the underlying node
        // fails to close (it may still be bound to its port). In that case we
        // deliberately leave the map entry, the port reservation and the
        // storage folder in place rather than tearing them down — mirrors the
        // publish path's "keep the port reserved" stance. Releasing the port
        // could hand a still-bound port to the next publish (EADDRINUSE), and
        // dropping the map entry would discard the only handle to the live
        // node. The slot stays reserved until Homebridge restarts.
        try {
          await matterServer.stop()
        } catch (stopError) {
          log.warn(`Failed to stop external Matter server for ${accessory.displayName}; the matter.js server may still be bound. Keeping its port reserved and storage intact until Homebridge restarts.`, stopError)
          continue
        }

        // Remove from the map, and from the list requests are routed by
        this.externalMatterServers.delete(accessory.UUID)
        if (matterServer.username) {
          this.forgetExternalMatterBridge(matterServer.username)
        }
        this.pendingExternalRegistrations.delete(accessory.UUID)

        // Clean up storage folder
        // Generate the same uniqueId that was used when creating the server
        const advertiseAddress = generate(accessory.UUID)
        const uniqueId = advertiseAddress.replace(COLON_RE, '')
        // Hand the Matter port back to the allocator so the slot can be
        // reused — without this, the allocator's pool monotonically
        // shrinks across the install's lifetime.
        this.releaseExternalMatterPort(uniqueId)
        const storagePath = path.join(User.matterPath(), uniqueId)

        try {
          log.debug(`Removing Matter storage for external accessory at: ${storagePath}`)
          rmSync(storagePath, { recursive: true, force: true })
          log.info(`✓ Cleaned up storage for external Matter accessory: ${accessory.displayName}`)
        } catch (error) {
          log.error(`Failed to clean up storage for external Matter accessory ${accessory.displayName}:`, error)
        }

        log.info(`✓ External Matter accessory unregistered: ${accessory.displayName}`)
      } catch (error) {
        log.error(`Failed to unregister external Matter accessory ${accessory.displayName}:`, error)
      }
    }
  }

  /**
   * Deserialize SerializedMatterAccessory from cache to MatterAccessory for plugin use
   * Converts internal cache format to the public API format plugins expect
   */
  private deserializeMatterAccessory(serialized: SerializedMatterAccessory): MatterAccessory {
    return {
      UUID: serialized.uuid, // Convert lowercase uuid to uppercase UUID
      displayName: serialized.displayName,
      deviceType: serialized.deviceType as any, // Type info only (full EndpointType not restorable from cache)
      serialNumber: serialized.serialNumber,
      manufacturer: serialized.manufacturer,
      model: serialized.model,
      firmwareRevision: serialized.firmwareRevision,
      hardwareRevision: serialized.hardwareRevision,
      softwareVersion: serialized.softwareVersion,
      // Ensure non-optional context. A copy, so the cached entry stays as it was saved when the plugin changes it
      context: structuredClone(serialized.context ?? {}),
      clusters: serialized.clusters,
      parts: serialized.parts as any, // Part types not fully restorable from cache
      // Note: handlers and getState are not restored from cache - plugins must provide these
    }
  }
}
