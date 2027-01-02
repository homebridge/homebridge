/**
 * Server Lifecycle Manager
 *
 * Handles start(), stop(), cleanup(),
 * runServer(), createServerNodeWithRecovery(), and storage setup.
 */

import type { ServerNode, VariableService } from '@matter/main'

import type { MatterAccessoryCache } from '../accessoryCache.js'
import type { MatterServerConfig } from '../sharedTypes.js'
import type { InternalMatterAccessory } from '../types.js'
import type { CommissioningDeps, CommissioningManager } from './CommissioningManager.js'
import type { FabricManager } from './FabricManager.js'

import { constants } from 'node:fs'
import { access, chmod, mkdir, rename } from 'node:fs/promises'
import { homedir, release } from 'node:os'
import { isAbsolute, join, normalize, relative, resolve } from 'node:path'
import process from 'node:process'

import { Endpoint,
  Environment,
  Filesystem,
  ServerNode as MatterServerNode,
  VendorId } from '@matter/main'
import { AggregatorEndpoint as AggregatorEndpointType } from '@matter/main/endpoints'
import { NodeJsFilesystem } from '@matter/nodejs'

import { DEFAULT_BRIDGE_DEFAULTS } from '../../bridgeService.js'
import { Logger } from '../../logger.js'
import { User } from '../../user.js'
import getVersion from '../../version.js'
import { truncateUtf8 } from '../configValidator.js'
import { errorHandler } from '../errorHandler.js'
import { MatterDeviceError } from '../types.js'
import { resolveInterfaceNames, stripVendorFromLabel } from '../utils.js'
import {
  STORAGE_LOCK_RETRY_ATTEMPTS,
  STORAGE_LOCK_RETRY_DELAY_MS,
} from './ServerConfig.js'
import { reclaimStaleStorageLock, recordStorageLockOwner } from './storageLock.js'

const log = Logger.withPrefix('Matter/Server')

/**
 * Messages of matter.js for stored data it can not read back.
 *
 * 'key-input' was in this list and could never match: it is the `id` of
 * matter.js's KeyInputError, not part of any message. It is not replaced by a
 * test for that class on purpose: matter.js throws KeyInputError for many key
 * problems that have nothing to do with stored data, and a match here sets
 * the bridge's pairings aside.
 */
const CORRUPT_STORAGE_MESSAGES = ['Invalid public key encoding', 'FabricManager unavailable']

/** The `code` of a system error, such as EACCES, ENOSPC or EMFILE. */
const SYSTEM_ERROR_CODE_RE = /^E[A-Z0-9]+$/

/** The start of a server was overtaken by its stop. */
class StartCancelledError extends Error {
  constructor() {
    super('The start of the Matter server was cancelled because it was asked to stop')
    this.name = 'StartCancelledError'
  }
}

export interface ServerLifecycleDeps {
  config: MatterServerConfig
  commissioningManager: CommissioningManager
  fabricManager: FabricManager
  getCommissioningDeps: () => CommissioningDeps
  getAccessoryCache: () => MatterAccessoryCache | null
  setAccessoryCache: (cache: MatterAccessoryCache) => void
  /**
   * Rebuilds cached accessories into the aggregator. Called after the
   * aggregator exists but BEFORE the server node goes online, so that a
   * commissioned controller reconnecting during startup never observes a
   * shrunken parts list (which makes controllers treat the missing endpoints
   * as removed devices and e.g. discard their room assignments).
   */
  restoreAccessoriesFromCache?: () => Promise<void>
  setServerNode: (node: ServerNode | null) => void
  getServerNode: () => ServerNode | null
  setAggregator: (agg: Endpoint<typeof AggregatorEndpointType> | null) => void
  getAggregator: () => Endpoint<typeof AggregatorEndpointType> | null
  setIsRunning: (running: boolean) => void
  getIsRunning: () => boolean
  /** Told when matter.js took the node offline without Homebridge asking. */
  noteStoppedByItself?: () => void
  cleanupHandlers: Array<() => void | Promise<void>>
}

export class ServerLifecycle {
  public matterStoragePath?: string

  // This server's own matter.js environment (a child of Environment.default)
  private environment?: Environment

  // True from the first to the last line of start()
  private starting = false

  // stop() was called while start() was still at work (a SIGTERM during start-up)
  private stopRequestedWhileStarting = false

  /**
   * Whether a ServerNode creation failure is a transient storage-lock contention
   * (a previous instance still releasing the lock) rather than a hard failure.
   *
   * matter.js already reclaims stale locks left by a crashed owner, so only a
   * live previous instance produces "locked by another process". The
   * "already locked by this process" variant is a bug, not a race, so it is
   * deliberately not treated as transient.
   */
  private isTransientStorageLock(error: unknown): boolean {
    // matter.js reports the lock as the CAUSE of a "node store unavailable"
    // error, so look down the chain and not only at the top message.
    for (let current: unknown = error, depth = 0; current !== undefined && current !== null && depth < 10; depth++) {
      const message = current instanceof Error
        ? current.message
        : String(current)
      if (message.includes('locked by another process')) {
        return true
      }
      current = current instanceof Error
        ? current.cause
        : undefined
    }
    return false
  }

  /**
   * Create a ServerNode, retrying on transient storage-lock contention.
   *
   * Without this, a quick restart where the previous process is still releasing
   * the storage lock throws straight out of start(), which disables Matter for
   * the entire process lifetime with no retry (a transient condition turned into
   * a hard failure).
   */
  private async createServerNode(
    nodeOptions: Parameters<typeof MatterServerNode.create>[0],
  ): Promise<ServerNode> {
    let lockReclaimed = false
    for (let attempt = 1; ; attempt++) {
      try {
        const node = await MatterServerNode.create(nodeOptions)
        // matter.js holds the storage lock now. Write down which process this
        // is, so that a later start can tell a lock that was left behind from
        // one that is in use without going by the clock.
        if (this.matterStoragePath && nodeOptions.id) {
          await recordStorageLockOwner(join(this.matterStoragePath, nodeOptions.id))
        }
        return node
      } catch (error: unknown) {
        if (!this.isTransientStorageLock(error)) {
          throw error
        }
        // A lock left behind by a run that was killed, whose process id now
        // belongs to another program, never clears by waiting (#4047). When
        // that can be proven the lock is removed, and matter.js is asked again
        // straight away.
        if (!lockReclaimed && this.matterStoragePath && nodeOptions.id && await reclaimStaleStorageLock(join(this.matterStoragePath, nodeOptions.id))) {
          lockReclaimed = true
          continue
        }
        if (attempt >= STORAGE_LOCK_RETRY_ATTEMPTS) {
          throw error
        }
        log.warn(
          'Matter storage is locked, most likely a previous instance is still shutting down '
          + `(attempt ${attempt}/${STORAGE_LOCK_RETRY_ATTEMPTS}); retrying in ${STORAGE_LOCK_RETRY_DELAY_MS}ms...`,
        )
        await new Promise(resolve => setTimeout(resolve, STORAGE_LOCK_RETRY_DELAY_MS))
      }
    }
  }

  /**
   * Whether a failed node creation was caused by stored data that matter.js
   * can not read back (a key it can not decode, a fabric entry of the wrong
   * shape), as opposed to the storage not being reachable at all.
   *
   * A system error anywhere in the chain (permission denied, disk full, too
   * many open files) is never corruption: the data is fine, and whoever fixes
   * the cause gets every pairing back.
   */
  private isCorruptStorageError(error: unknown): boolean {
    let corrupt = false
    let current: unknown = error
    for (let depth = 0; current instanceof Error && depth < 10; depth++) {
      const { message, cause } = current
      const code = (current as { code?: unknown }).code
      if (typeof code === 'string' && SYSTEM_ERROR_CODE_RE.test(code)) {
        return false
      }
      if (CORRUPT_STORAGE_MESSAGES.some(text => message.includes(text))) {
        corrupt = true
      }
      current = cause
    }
    return corrupt
  }

  /**
   * Create the ServerNode. When its stored data turns out to be unreadable,
   * the node's folder is set aside under a new name, so the next start begins
   * a new bridge. Nothing is deleted: the pairings in the old folder are lost
   * to this bridge, but the folder is there to look at or put back.
   */
  async createServerNodeWithRecovery(
    nodeOptions: Parameters<typeof MatterServerNode.create>[0],
    sanitizedId: string,
  ): Promise<ServerNode> {
    try {
      return await this.createServerNode(nodeOptions)
    } catch (error: unknown) {
      if (!this.isCorruptStorageError(error) || !this.matterStoragePath) {
        throw error
      }

      const nodeStorePath = join(this.matterStoragePath, sanitizedId)
      const setAsidePath = `${nodeStorePath}.corrupt-${new Date().toISOString().replace(/[:.]/g, '-')}`
      log.error('The stored Matter data of this bridge can not be read:', error)
      try {
        await rename(nodeStorePath, setAsidePath)
      } catch (renameError) {
        log.error(`Could not set the unreadable Matter data aside (${nodeStorePath}):`, renameError)
        throw error
      }
      // No second attempt in this run: matter.js keeps the storage it opened
      // for the failed attempt, so creating the node again here fails as well.
      // The next start finds no stored data and begins a new bridge.
      throw new Error(
        `The stored Matter data of this bridge could not be read. It was set aside as ${setAsidePath}; nothing was deleted. `
        + 'Restart Homebridge: this bridge then starts as a new, unpaired Matter bridge, to be removed from your controllers and paired again.',
        { cause: error },
      )
    }
  }

  /**
   * This server's own matter.js environment, with its own storage folder.
   *
   * Environment.default is one object for the whole process, so setting the
   * folder there let two servers that start at the same time (two external
   * accessories, say) open their node storage in whichever folder was set
   * last. Everything else is inherited from the default.
   */
  private createEnvironment(id: string): Environment {
    this.environment = new Environment(`homebridge-${id}`, Environment.default)
    this.environment.set(Filesystem, new NodeJsFilesystem(this.matterStoragePath!))
    return this.environment
  }

  /**
   * Set up and validate storage
   */
  async setupStorage(config: MatterServerConfig): Promise<MatterAccessoryCache> {
    if (!config.storagePath) {
      throw new Error('Storage path is required for Matter server')
    }

    const storagePath = resolve(config.storagePath)
    const normalizedPath = normalize(storagePath)

    // Ensure path is within allowed directories. The instance's own configured
    // storage path (the `-U` flag) is the authoritative base - the old list
    // only guessed at three likely locations, so any custom storage path, and
    // every Windows setup whose stored path differed from the guess by nothing
    // more than letter case, crashed here at startup (#3987).
    const allowedBasePaths = [
      resolve(User.storagePath()),
      resolve(homedir(), '.homebridge'),
      resolve(process.cwd()),
      '/var/lib/homebridge',
    ]

    // `relative` rather than a raw prefix: it compares Windows paths
    // case-insensitively (`C:\` and `c:\` are the same directory), and a
    // sibling that merely shares the prefix (`.homebridge-evil`) resolves to a
    // `..` escape rather than passing as `startsWith` would have let it.
    const isAllowed = allowedBasePaths.some((basePath) => {
      const relativePath = relative(basePath, normalizedPath)
      return relativePath === '' || (!relativePath.startsWith('..') && !isAbsolute(relativePath))
    })

    if (!isAllowed) {
      throw new Error(`Storage path not allowed: ${normalizedPath}. Must be within homebridge directories.`)
    }

    // Ensure the storage directory exists with proper permissions
    try {
      await mkdir(normalizedPath, { recursive: true })
      await access(normalizedPath, constants.R_OK | constants.W_OK)
    } catch (error) {
      throw new Error(`Storage path not accessible: ${error}`)
    }

    // Create bridge-specific storage directory
    const bridgeId = config.uniqueId || 'default'
    this.matterStoragePath = join(normalizedPath, bridgeId)
    // For the user that runs Homebridge only. The folder holds the keys of
    // the pairings, the pairing code and the accessory cache, and with the
    // default mode every other user of the computer could read them. The
    // chmod is for a folder that an older version made; a file system that
    // has no such modes is left as it is.
    await mkdir(this.matterStoragePath, { recursive: true, mode: 0o700 })
    await chmod(this.matterStoragePath, 0o700).catch(() => {})

    this.createEnvironment(bridgeId)

    // Create accessory cache
    const { MatterAccessoryCache } = await import('../accessoryCache.js')
    const cache = new MatterAccessoryCache(normalizedPath, bridgeId)

    log.info(`Matter storage initialized at: ${this.matterStoragePath}`)

    return cache
  }

  /**
   * Start the Matter server
   */
  async start(deps: ServerLifecycleDeps): Promise<void> {
    if (deps.getIsRunning()) {
      log.warn('Matter server is already running')
      return
    }

    this.starting = true
    this.stopRequestedWhileStarting = false
    try {
      log.info('Starting Matter.js server...')

      // Set up storage
      const cache = await this.setupStorage(deps.config)
      deps.setAccessoryCache(cache)

      // Load or generate commissioning credentials
      await deps.commissioningManager.loadOrGenerateCredentials(this.matterStoragePath!)

      // The passcode is not logged here: the pairing banner is the one place for it.
      log.info(`Configuration: Port=${deps.config.port}`)

      const commissioningOptions = {
        passcode: deps.commissioningManager.passcode,
        discriminator: deps.commissioningManager.discriminator,
      }

      const displayName = deps.config.displayName || 'Matter Device'

      const sanitizedId = deps.config.uniqueId!

      // Apple homed refuses to register nodes whose firmware metadata is
      // missing or unparseable ("invalid matter AFU settings") - which
      // silently breaks its whole control path. Derive a consistent
      // numeric+string version pair from the configured firmware revision.
      const versionMatch = /(\d+)\.(\d+)\.(\d+)/.exec(deps.config.firmwareRevision || getVersion() || '')
      const version = versionMatch
        ? [Number(versionMatch[1]) & 0xFF, Number(versionMatch[2]) & 0xFF, Number(versionMatch[3]) & 0xFF]
        : [1, 0, 0]

      // An external accessory is a node in its own right, so this cluster is the
      // only place the plugin's manufacturer and model can appear - a bridged
      // accessory gets them on its own bridgedDeviceBasicInformation instead,
      // which this node does not have. Without this the node reported
      // "Homebridge" as the manufacturer and its own name as the model (#3996).
      //
      // ⚠️ Deliberately external-only. The main bridge and every child bridge
      // pass a manufacturer and model into this same config too, but theirs are
      // "homebridge.io" and "homebridge" - reading them here would rewrite the
      // identity of every commissioned bridge as a side effect of this fix.
      const isExternal = deps.config.externalAccessory === true
      const vendorName = (isExternal ? deps.config.manufacturer : undefined) || DEFAULT_BRIDGE_DEFAULTS.vendorName
      const productName = truncateUtf8((isExternal ? deps.config.model : undefined) || displayName, 32)
      // productLabel SHALL NOT include the vendor name per the Matter spec.
      // Fall back when stripping the vendor consumes the whole display name.
      const labelFallback = isExternal
        ? (deps.config.model || 'Device')
        : 'Bridge'

      const nodeOptions: Parameters<typeof MatterServerNode.create>[0] = {
        id: sanitizedId,
        environment: this.environment,
        network: {
          port: deps.config.port,
          ipv4: true,
        },
        commissioning: commissioningOptions,
        basicInformation: {
          nodeLabel: truncateUtf8(displayName, 32),
          // vendorId stays as issued: an uncertified node cannot claim a real
          // Matter vendor ID, and vendorName is free text unrelated to it
          vendorId: VendorId(deps.commissioningManager.vendorId),
          vendorName,
          productId: deps.commissioningManager.productId,
          productName,
          productLabel: truncateUtf8(stripVendorFromLabel(displayName, vendorName) || labelFallback, 64),
          serialNumber: deps.config.serialNumber || deps.config.uniqueId,
          hardwareVersion: 1,
          hardwareVersionString: release(),
          softwareVersion: (version[0] << 16) | (version[1] << 8) | version[2],
          // Keep the full version string (including any pre-release suffix) so
          // beta builds remain identifiable to controllers/support; only the
          // numeric softwareVersion is derived from the parsed triplet.
          softwareVersionString: deps.config.firmwareRevision || getVersion(),
          reachable: true,
        },
      }

      if (!deps.config.externalAccessory) {
        nodeOptions.productDescription = {
          // The DN key of the commissionable announcement holds at most 32
          // bytes, which a child bridge named after its plugin, or a name of
          // 11 Chinese or Japanese characters, can exceed. The Matter SDK's
          // parser cuts at the 32nd byte even inside a character, so cut here
          // between characters instead.
          name: truncateUtf8(displayName, 32),
          deviceType: AggregatorEndpointType.deviceType,
        }
      }

      // Determine the mDNS network interface to use. MdnsService reads
      // 'mdns.networkInterface' when it is constructed (inside
      // createServerNodeWithRecovery), so the value MUST be set before that call.
      //
      // ⚠️ bridge.bind limits Matter's mDNS only. The Matter port itself (UDP)
      // listens on every interface: matter.js binds it to the addresses in
      // `network.listeningAddressIpv4` / `listeningAddressIpv6`, which
      // Homebridge does not set. `network.interface` was set here before in
      // the belief that it did this. It does not: matter.js only reads it to
      // label interfaces in the general diagnostics list, and logs an error
      // for it ("Property interface is unsupported") each time the last
      // controller removes the bridge.

      // Clear any previously set values from a prior server instance. Environment.default is
      // a singleton shared across all server instances in the process.
      // VariableService.get() returns a direct reference to the internal vars object, so
      // deleting the key here mutates the stored value without needing a private API.
      const mdnsVars = Environment.default.vars.get<VariableService.Map>('mdns')
      if (typeof mdnsVars === 'object' && mdnsVars !== null && 'networkInterface' in mdnsVars) {
        delete mdnsVars.networkInterface
        log.debug('Cleared mdns.networkInterface from environment before ServerNode creation')
      }
      if (typeof mdnsVars === 'object' && mdnsVars !== null && 'ipv4' in mdnsVars) {
        delete mdnsVars.ipv4
        log.debug('Cleared mdns.ipv4 from environment before ServerNode creation')
      }

      // Homebridge handles SIGTERM/SIGINT itself, in the main process and in every
      // child bridge, and stops each node in turn. matter.js trapping the same
      // signals raced that: it closed the shared mDNS service while the nodes were
      // still withdrawing their announcements, which 0.18 reports as an error
      // ("MDNS discovery cache is closed") on every shutdown of an unpaired node.
      // Set before the ServerNode exists, as the runtime reads it when it starts.
      Environment.default.vars.set('runtime.signals', false)

      // Set mdns.ipv4 BEFORE creating the ServerNode — MdnsService reads it at
      // construction time, like mdns.networkInterface below.
      if (deps.config.disableIpv4) {
        Environment.default.vars.set('mdns.ipv4', false)
        log.info('Matter mDNS configured as IPv6-only (disableIpv4: true)')
      }

      // Set mdns.networkInterface BEFORE creating the ServerNode.
      //
      // bridge.bind may hold IP addresses as well as interface names (HAP takes
      // both), but matter.js wants a name: given an address, or a name this
      // machine does not have, its mDNS service fails and the node never
      // starts. So work out the names, here at start so that an address is
      // resolved against the interfaces this run actually has, and say so when
      // an entry matches nothing.
      const { names: interfaceNames, unknown: unknownBindEntries, unspecified: unspecifiedBindEntries } = resolveInterfaceNames(deps.config.networkInterfaces ?? [])
      for (const entry of unknownBindEntries) {
        log.warn(`bridge.bind entry "${entry}" is not the name or an address of a network interface on this machine. It is ignored for Matter.`)
      }
      if (interfaceNames.length > 0) {
        // Use the interface from bridge.bind — same interface Homebridge's HAP stack uses.
        // matter.js only accepts a single string for mdns.networkInterface.
        const [primary, ...rest] = interfaceNames
        Environment.default.vars.set('mdns.networkInterface', primary)
        if (rest.length === 0) {
          log.info(`Configured Matter mDNS to bind to interface: ${primary} (the Matter port itself listens on all interfaces)`)
        } else {
          log.info(`Configured Matter mDNS to bind to interface: ${primary} (matter.js only supports a single mDNS interface; the other interfaces in bridge.bind — ${rest.join(', ')} — are unused for mDNS).`)
        }
      } else if (unspecifiedBindEntries.length > 0) {
        // HAP reads 0.0.0.0 / :: in bridge.bind as "every interface", so Matter does the same.
        log.info(`bridge.bind holds the unspecified address ${unspecifiedBindEntries.join(', ')}. Matter mDNS will listen on all network interfaces.`)
      } else if (unknownBindEntries.length > 0) {
        log.warn('No bridge.bind entry matches a network interface on this machine. Matter mDNS will listen on all network interfaces.')
      } else {
        // No bridge.bind configured — Matter mDNS will listen on all interfaces, consistent
        // with Homebridge's own HAP/ciao mDNS behaviour when bind is unset.
        log.warn('bridge.bind is not set. Matter mDNS will listen on all network interfaces, which increases CPU usage. Set bridge.bind in your Homebridge config to an interface name or one of its IP addresses to restrict it to a single interface.')
      }

      const serverNode = await this.createServerNodeWithRecovery(nodeOptions, sanitizedId)
      deps.setServerNode(serverNode)
      this.throwIfStopRequested()

      // Set up commissioning event listeners. Register a matching cleanup
      // handler so the matter.js Observable observers (which capture deps and
      // the manager) are released on stop().
      deps.commissioningManager.setupCommissioningEventListeners(deps.getCommissioningDeps())
      deps.cleanupHandlers.push(() => {
        deps.commissioningManager.teardownCommissioningEventListeners()
      })

      // Create aggregator endpoint for bridge pattern
      if (!deps.config.externalAccessory) {
        const aggregator = new Endpoint(AggregatorEndpointType, {
          id: 'homebridge-aggregator',
        })
        await serverNode.add(aggregator)
        deps.setAggregator(aggregator)
        log.debug('Created aggregator endpoint for bridged mode')
      } else {
        log.debug('External accessory mode - skipping aggregator creation')
      }

      // Generate and display commissioning information
      await deps.commissioningManager.generateCommissioningInfo(deps.getCommissioningDeps())

      // No signal listeners here. The main process and every child bridge
      // handle SIGINT/SIGTERM themselves and stop each of their Matter servers
      // through the manager's teardown(). A listener per server stopped every
      // server a second time at the same moment, and the eleventh server in a
      // process tripped Node's MaxListenersExceededWarning.

      if (!deps.config.externalAccessory) {
        // Restore cached accessories into the aggregator before going online.
        // Controllers (verified with an Apple Home hub) re-establish their
        // subscription within the first second of the node coming online and
        // prune any bridged device missing from the parts list at that moment.
        if (deps.restoreAccessoriesFromCache) {
          await deps.restoreAccessoriesFromCache()
        }
        // Also in deferred-online mode: a stop during the restore ends the start here
        this.throwIfStopRequested()

        if (deps.config.deferOnline) {
          // Deferred-online mode: the node is fully built (cache restored) but
          // stays offline until runServer() - plugins register against the
          // offline node so its FIRST advertisement already carries the final
          // structure, and subscription re-establishment runs on a quiet node.
          log.info('Deferred online mode - Matter node built, waiting for initial registrations before going online')
        } else {
          this.throwIfStopRequested()
          await this.startServerNode(serverNode, deps)
        }
      } else {
        log.debug('External accessory mode - server prepared but not running yet (will start after device registration)')
      }
      if (deps.getIsRunning()) {
        log.info(`Matter server started successfully on port ${deps.config.port}`)
      } else {
        // an external accessory, or a bridge that waits for its accessories
        log.info(`Matter server prepared for port ${deps.config.port} (it goes on the network once its accessories are registered)`)
      }
    } catch (error) {
      if (error instanceof StartCancelledError) {
        log.info('Matter server start was cancelled, as Homebridge is stopping')
        // A restore that was cut short asked for a save of the accessories it
        // got to. Writing that would drop every cached accessory it did not reach.
        deps.getAccessoryCache()?.cancelPendingSave()
      } else {
        log.error('Failed to start Matter server:', error)
      }
      // If we created a ServerNode before failing (e.g. commissioning setup
      // or aggregator creation threw), close it so its internal storage
      // adapters and observables are torn down rather than left for GC.
      // Previously `cleanup()` only nulled the reference, which left those
      // matter.js-internal resources hanging until the process exited.
      // close() can itself throw on a half-built node — swallow that and
      // let cleanup() run regardless, since we're already in the error
      // path and want to fall through to the caller's catch with the
      // original error.
      const partialNode = deps.getServerNode()
      let nodeMayStillBeBound = false
      if (partialNode) {
        try {
          await partialNode.close()
        } catch (closeError) {
          nodeMayStillBeBound = true
          log.debug('Failed to close half-built ServerNode during start error path:', closeError)
          // Signal to callers (e.g. the external accessory publisher) that the
          // half-built node may still hold its port bound. Without this flag a
          // caller treats any start() failure as "port never bound, safe to
          // release", and the allocator could hand the same port to a later
          // accessory and hit EADDRINUSE. Annotating the rethrown error keeps
          // the original error type/stack intact while carrying the signal.
          if (error !== null && typeof error === 'object') {
            (error as { portMayStillBeBound?: boolean }).portMayStillBeBound = true
          }
        }
      }
      // When close() failed the node may still be bound to its port (the caller
      // keeps the port reserved via portMayStillBeBound). Preserve the ServerNode
      // reference and — if a shutdown handler was already registered — keep it,
      // so the orphaned node retains a retry handle and a graceful-shutdown hook
      // on process exit. cleanup() honours preserveNodeReference for both. This
      // mirrors stop()'s close-failure path; dropping them here would strand a
      // still-bound node with no way to address or tear it down.
      await this.cleanup(deps, { preserveNodeReference: nodeMayStillBeBound })
      throw error
    } finally {
      this.starting = false
    }
  }

  /**
   * Give up a start that stop() overtook.
   *
   * A stop that came while the node was still being created found nothing to
   * stop and returned, and the start then carried on and put the node on the
   * network of a Homebridge that was shutting down. The start now ends here
   * instead: its error path closes the node it built.
   */
  /**
   * Whether stop() was called while a start() is still at work. The cache
   * restore checks it between accessories, so it stops early.
   */
  isStopRequested(): boolean {
    return this.starting && this.stopRequestedWhileStarting
  }

  private throwIfStopRequested(): void {
    if (this.stopRequestedWhileStarting) {
      throw new StartCancelledError()
    }
  }

  /**
   * Run the server after devices have been added (for external accessory and
   * deferred-online modes)
   */
  async runServer(deps: ServerLifecycleDeps): Promise<void> {
    const serverNode = deps.getServerNode()
    if (!serverNode) {
      throw new MatterDeviceError('Server node not initialized - call start() first')
    }

    if (deps.getIsRunning()) {
      log.warn('Matter server is already running')
      return
    }

    if (!deps.config.externalAccessory && !deps.config.deferOnline) {
      throw new MatterDeviceError('runServer() should only be called when externalAccessory or deferOnline mode is enabled')
    }

    log.debug('Running deferred server with device(s) already attached')

    await this.startServerNode(serverNode, deps)
    log.info('Matter server is now running')
  }

  /**
   * Start the server node, wait for it to be ready, load cache, and update commissioning info.
   * Shared by both start() (non-external mode) and runServer() (deferred external mode).
   */
  private async startServerNode(serverNode: ServerNode, deps: ServerLifecycleDeps): Promise<void> {
    // start() resolves once the node is online and rejects when it cannot get
    // there (the port is taken, say), so a failed start reaches the caller.
    // The older run() call was not awaited: its failure was only logged, and
    // the server was still reported as started and running.
    await serverNode.start()

    // Log the end of the node, whenever that comes.
    Promise.resolve(serverNode.construction.closed).then(
      () => {
        log.info('Matter server stopped normally')
      },
      (error: unknown) => {
        log.error('Matter server stopped with error:', error)
        errorHandler.handleError(error instanceof Error
          ? error
          : new Error(String(error)), 'server-runtime')
      },
    )

    const cache = deps.getAccessoryCache()
    if (cache) {
      const loaded = await cache.load()
      log.debug(`Matter cache loaded: ${loaded.size} accessories`)
    } else {
      log.debug('No accessory cache available')
    }

    deps.commissioningManager.updateCommissioningFile(deps.getCommissioningDeps()).catch((error) => {
      log.warn('Failed to update commissioning file on startup:', error)
    })

    deps.setIsRunning(true)
    this.watchForUnrequestedStop(serverNode, deps)
  }

  /**
   * Notice a node that goes offline when Homebridge did not stop it.
   *
   * Every matter.js node in a process is a worker of one shared runtime, and
   * a background task of any node that fails makes that runtime shut all of
   * them down. Homebridge logged "stopped normally" and went on reporting the
   * server as running. Now it says so, and no longer reports it as running.
   * The server is not started again: the cause is an internal error, and a
   * restart of Homebridge is the way to a known state.
   *
   * Two cases are not this one. Homebridge's own stop() marks the server as
   * not running before it closes the node. And when the last controller
   * removes the bridge, matter.js resets the node: it goes offline and comes
   * straight back, still wanting to be online.
   */
  private watchForUnrequestedStop(serverNode: ServerNode, deps: ServerLifecycleDeps): void {
    const onOffline = (): void => {
      if (!deps.getIsRunning() || serverNode.lifecycle.shouldBeOnline) {
        return
      }
      deps.setIsRunning(false)
      deps.noteStoppedByItself?.()
      log.error(
        `The Matter server on port ${deps.config.port} went offline without being asked to. matter.js shut it down, `
        + 'most likely after an internal error, which is logged above. Its accessories can not be reached over Matter until Homebridge is restarted.',
      )
    }
    serverNode.lifecycle.offline.on(onOffline)
    deps.cleanupHandlers.push(() => {
      serverNode.lifecycle.offline.off(onOffline)
    })
  }

  /**
   * Stop the Matter server.
   *
   * External-accessory mode runs `start()` (which creates the ServerNode) but
   * defers `runServer()` until after accessory registration — between those
   * two steps `isRunning` is still false. A check of just `isRunning` would
   * skip cleanup and leave the half-initialised server node leaked when a
   * publish failure called `stop()` in its catch block. Tear down any
   * resources we actually allocated, regardless of `isRunning`.
   */
  async stop(deps: ServerLifecycleDeps, accessories: Map<string, InternalMatterAccessory>): Promise<void> {
    const isRunning = deps.getIsRunning()
    const serverNode = deps.getServerNode()

    // Tell a start() that is still at work to give up (see throwIfStopRequested)
    if (this.starting) {
      this.stopRequestedWhileStarting = true
    }

    if (!isRunning && !serverNode) {
      log.debug('Matter server is not running and has no resources to clean up')
      return
    }

    deps.setIsRunning(false)

    // Capture (don't immediately throw) a close() failure so we can still
    // run cleanupHandlers, then surface it to the caller. Callers (e.g.
    // publishExternalMatterAccessory) gate port release on stop() resolving
    // cleanly — if close() failed, the matter.js server may still be bound to
    // the port and the caller must see the rejection so it keeps the port
    // reserved.
    let closeError: unknown

    try {
      // Persist the accessory cache when the server reached the running
      // state — an init-but-never-ran external server has no meaningful
      // state to save. A bridge also writes a save that is still waiting,
      // whether it is online yet or not and also when no accessory is left:
      // that save is how the removal of the last accessory reaches the file.
      // Without it the removed accessory came back at the next start.
      const cache = deps.getAccessoryCache()
      // Not while a start() is still restoring the cache: the list then holds
      // only the accessories restored so far, and the save would drop the rest
      // from the file.
      const savePending = cache?.hasPendingSave() === true && !deps.config.externalAccessory && !this.starting
      if (cache && ((isRunning && accessories.size > 0) || savePending)) {
        try {
          await cache.save(accessories)
          log.debug('Saved accessory cache before shutdown')
        } catch (error) {
          // Persistence is best-effort during teardown. Still close the node
          // and run cleanup if storage is unavailable.
          log.error('Failed to save accessory cache before shutdown:', error)
        }
      }

      if (serverNode) {
        try {
          await serverNode.close()
          log.debug('ServerNode closed (all endpoints cleaned up)')
        } catch (err) {
          closeError = err
          log.debug('Failed to close ServerNode (port may still be bound):', err)
        }
      }

      // Only drop the in-memory accessory state once the node has actually
      // closed. When close() fails we preserve the serverNode (below) so the
      // caller can retry stop(); clearing the map now would strand that retry
      // with no accessory state behind the still-alive node.
      if (!closeError) {
        // A debounced cache save may still be armed from accessory
        // registration (requestSave). It captured this same map by reference,
        // so if it fired after the clear() below it would persist an empty map
        // and wipe the external accessory's cache. Cancel it first — this must
        // happen regardless of isRunning, because an init-but-never-ran
        // external server still armed saves during registration yet skipped
        // the isRunning-gated save above.
        deps.getAccessoryCache()?.cancelPendingSave()
        accessories.clear()
      }

      // Always run cleanup so the cleanupHandlers fire even when close()
      // failed. When close() failed we hold onto the serverNode reference so a
      // caller could retry stop() —
      // otherwise cleanup would null it out and a retry would see no node and
      // silently no-op, stranding a potentially still-bound matter.js server
      // with no handle to close it.
      await this.cleanup(deps, { preserveNodeReference: closeError !== undefined })
      if (closeError) {
        // Surface the close failure now that cleanup has run. The caller's
        // catch sees the rejection and decides what to do about the port.
        throw closeError
      }
      log.info(isRunning ? 'Matter server stopped' : 'Matter server cleaned up (initialised but never ran)')
    } catch (error) {
      log.error('Error stopping Matter server:', error)
      await errorHandler.handleError(error as Error, 'server-stop')
      throw error
    } finally {
      deps.setIsRunning(false)
    }
  }

  /**
   * Cleanup resources.
   *
   * `preserveNodeReference` is set by stop() when `serverNode.close()` failed —
   * matter.js may still be holding the port, and dropping the reference would
   * leave no way to retry the close. The cleanupHandlers are always run
   * because they are independent of the node reference.
   */
  async cleanup(
    deps: ServerLifecycleDeps,
    options: { preserveNodeReference?: boolean } = {},
  ): Promise<void> {
    for (const handler of deps.cleanupHandlers) {
      try {
        await handler()
      } catch (error) {
        log.debug('Error during cleanup handler:', error)
      }
    }
    deps.cleanupHandlers.length = 0

    if (!options.preserveNodeReference) {
      deps.setServerNode(null)
      deps.setAggregator(null)
    }
    deps.setIsRunning(false)
  }
}
