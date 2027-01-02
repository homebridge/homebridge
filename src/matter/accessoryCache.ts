/* global NodeJS */

/**
 * Matter Accessory Cache
 *
 * Handles persistence of Matter accessories across Homebridge restarts.
 * Similar to HAP's cached accessories, but designed for Matter's simpler API.
 */

import type { DeclaredClusterState, InternalMatterAccessory } from './types.js'

import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

import { Logger } from '../logger.js'
import { declaredClusterFeatures } from './clusterFeatures.js'

const log = Logger.withPrefix('Matter/Accessories')

/**
 * Serializable Matter accessory part (excludes functions and runtime state)
 */
export interface SerializedMatterAccessoryPart {
  id: string
  displayName?: string
  deviceType: {
    name?: string
    code?: number
    /** The features the plugin composed each cluster with, see declaredClusterFeatures */
    clusterFeatures?: Record<string, string[]>
  }
  features?: InternalMatterAccessory['features']
  clusters: {
    [clusterName: string]: {
      [attributeName: string]: unknown
    }
  }
  /** Names of the clusters the plugin registered handlers for, see handlerClusterNames */
  handlerClusters?: string[]
}

/**
 * Serializable Matter accessory (excludes functions and runtime state)
 * Plugin developers should work with MatterAccessory instead.
 */
export interface SerializedMatterAccessory {
  plugin: string
  platform: string
  uuid: string // internal uses lowercase for JSON storage
  displayName: string
  deviceType: {
    name?: string
    code?: number
    /** The features the plugin composed each cluster with, see declaredClusterFeatures */
    clusterFeatures?: Record<string, string[]>
  }
  features?: InternalMatterAccessory['features']
  serialNumber: string
  manufacturer: string
  model: string
  firmwareRevision?: string
  hardwareRevision?: string
  softwareVersion?: string
  context: Record<string, unknown>
  clusters?: {
    [clusterName: string]: {
      [attributeName: string]: unknown
    }
  }
  /**
   * Names of the clusters the plugin registered handlers for. The handlers
   * are functions and cannot be saved, but a restore needs to know which
   * clusters had them: a cluster with handlers and no state to declare
   * (keypadInput, say) is otherwise restored without its Homebridge behavior.
   */
  handlerClusters?: string[]
  parts?: SerializedMatterAccessoryPart[]
  /**
   * What the plugin declared at its last registration, before the known state
   * was put over it. Missing in a cache written before this was saved.
   */
  declared?: DeclaredClusterState
}

/**
 * The sorted names of the clusters a handlers object covers, or undefined when there are none.
 */
export function handlerClusterNames(handlers?: Record<string, unknown>): string[] | undefined {
  const names = Object.keys(handlers ?? {}).sort()
  return names.length > 0
    ? names
    : undefined
}

/**
 * A copy of a plugin's context as the cache file holds it: what JSON can
 * write. Throws for a value JSON can not write (a bigint, a circular reference).
 */
function jsonCopy<T>(value: T): T {
  const text: string | undefined = JSON.stringify(value)
  return text === undefined
    ? undefined as T
    : JSON.parse(text)
}

/**
 * Matter Accessory Cache Manager
 */
export class MatterAccessoryCache {
  private readonly cacheFilePath: string
  private cachedAccessories: Map<string, SerializedMatterAccessory> = new Map()
  private readonly retained: Map<string, SerializedMatterAccessory> = new Map()
  /** Accessories already reported as not savable, so the log line is not repeated at every save. */
  private readonly unsavable: Set<string> = new Set()
  private cacheLoaded = false
  private cacheReadFailed = false
  private saveQueue: Promise<void> = Promise.resolve()
  private directoryEnsured = false
  private saveDebounceTimer: NodeJS.Timeout | null = null
  private readonly SAVE_DEBOUNCE_MS = 2000 // debounce cache saves by 2 seconds

  constructor(storagePath: string, bridgeId: string) {
    this.cacheFilePath = join(storagePath, bridgeId, 'accessories.json')
  }

  /**
   * Load cached accessories from disk
   * Returns a map of cached accessories keyed by UUID.
   * I/O failures preserve the file and suspend saves until a later load succeeds.
   */
  async load(): Promise<Map<string, SerializedMatterAccessory>> {
    if (this.cacheLoaded) {
      return this.cachedAccessories
    }

    let cacheContents: string
    try {
      cacheContents = await readFile(this.cacheFilePath, 'utf-8')
    } catch (error: unknown) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
        log.info('No cached Matter accessories found (first run)')
        this.cacheReadFailed = false
        this.cacheLoaded = true
        return this.cachedAccessories
      }

      // An unreadable file is not necessarily corrupt. Keep it intact and
      // prevent later registration/shutdown saves from replacing unread data.
      this.cacheReadFailed = true
      const errorMessage = error instanceof Error
        ? error.message
        : String(error)
      log.error(`Failed to read Matter accessory cache from ${this.cacheFilePath}: ${errorMessage}`)
      log.warn('Preserving unread Matter accessory cache; saves are disabled until the cache can be loaded. Check storage access and restart Homebridge.')
      return this.cachedAccessories
    }

    this.cacheReadFailed = false
    try {
      const cacheData = JSON.parse(cacheContents)

      if (!Array.isArray(cacheData)) {
        throw new TypeError('Cache file does not contain an array')
      }

      // Load accessories into map (only those with valid UUIDs)
      for (const serialized of cacheData) {
        if (serialized && typeof serialized === 'object' && !Array.isArray(serialized)
          && typeof serialized.uuid === 'string' && serialized.uuid.length > 0) {
          this.cachedAccessories.set(serialized.uuid, serialized)
        }
      }

      log.info(`Loaded ${this.cachedAccessories.size} cached Matter accessories`)

      // Directory must exist if we successfully loaded the cache file
      this.directoryEnsured = true
      this.cacheLoaded = true

      return this.cachedAccessories
    } catch (error: unknown) {
      // The file is there but what it holds is not a cache (no valid JSON,
      // or no list). Homebridge starts with no cached accessories. The file
      // is set aside under another name and not deleted, as the pairing data
      // of a bridge is: it is there to look at, or to repair and put back.
      const errorMessage = error instanceof Error
        ? error.message
        : String(error)
      log.error(`Failed to load Matter accessory cache from ${this.cacheFilePath}: ${errorMessage}`)

      const setAsidePath = `${this.cacheFilePath}.corrupt-${new Date().toISOString().replace(/[:.]/g, '-')}`
      try {
        await rename(this.cacheFilePath, setAsidePath)
        log.warn(`The damaged cache file is kept as ${setAsidePath}. Homebridge starts with no cached Matter accessories.`)
      } catch (renameError) {
        // non-fatal: the next save writes a new file in its place
        log.warn('The damaged cache file could not be set aside, and is replaced at the next save. Homebridge starts with no cached Matter accessories.')
        log.debug('Could not set the damaged cache file aside:', renameError)
      }

      this.cacheLoaded = true
      return this.cachedAccessories
    }
  }

  /**
   * Request a debounced save to cache
   * Multiple rapid calls within the debounce window will only result in one disk write
   * Use this for normal operations to reduce disk I/O
   */
  requestSave(accessories: Map<string, InternalMatterAccessory>): void {
    // Clear any existing debounce timer
    if (this.saveDebounceTimer) {
      clearTimeout(this.saveDebounceTimer)
    }

    // Schedule a new save after the debounce period
    this.saveDebounceTimer = setTimeout(() => {
      this.saveDebounceTimer = null
      this.save(accessories).catch((error) => {
        log.error('Debounced cache save failed:', error)
      })
    }, this.SAVE_DEBOUNCE_MS)
  }

  /**
   * Cancel any pending debounced save without writing.
   *
   * A debounced save captures the live accessories map by reference. If a
   * timer is still armed when the owning server tears down and clears that
   * map, the timer would later fire and persist an empty map — wiping the
   * cache. Callers that are about to clear the map (e.g. ServerLifecycle.stop)
   * must cancel first.
   *
   * @returns true if a pending save was cancelled, false if none was armed
   */
  cancelPendingSave(): boolean {
    if (this.saveDebounceTimer) {
      clearTimeout(this.saveDebounceTimer)
      this.saveDebounceTimer = null
      return true
    }
    return false
  }

  /** True while a debounced save is waiting to be written. */
  hasPendingSave(): boolean {
    return this.saveDebounceTimer !== null
  }

  /**
   * Save accessories to cache immediately (serialized to prevent concurrent write conflicts)
   * Uses a queue pattern to ensure saves are truly serialized even when called concurrently
   * Use this for shutdown/critical operations that need immediate persistence.
   * Rejects on failure; subsequent queued saves can still proceed.
   */
  async save(accessories: Map<string, InternalMatterAccessory>): Promise<void> {
    // Clear any pending debounced save since we're saving now
    if (this.saveDebounceTimer) {
      clearTimeout(this.saveDebounceTimer)
      this.saveDebounceTimer = null
    }

    // Chain this save to the end of the queue
    // This ensures all saves run sequentially without race conditions
    const save = this.saveQueue.then(() => this.performSave(accessories))
    // Keep the queue usable after a failure while returning this save's error.
    this.saveQueue = save.catch(() => {})

    // Wait for this save to complete
    await save
  }

  /**
   * Internal save implementation
   * Performs atomic write to prevent cache corruption on system crashes
   */
  private async performSave(accessories: Map<string, InternalMatterAccessory>): Promise<void> {
    // Check inside the queue so a read failure also protects against saves
    // that were enqueued before the failed load completed.
    if (this.cacheReadFailed) {
      log.warn('Skipping Matter accessory cache save to preserve unread data')
      return
    }

    const tempFilePath = `${this.cacheFilePath}.tmp`

    try {
      // Serialize accessories (strip out functions and non-serializable objects).
      // Each one on its own: an accessory with a value that can not be copied
      // (a function in its cluster state) must not stop the save for the rest.
      let serialized: SerializedMatterAccessory[] = []
      for (const accessory of accessories.values()) {
        try {
          serialized.push(this.serializeAccessory(accessory))
        } catch (error) {
          this.keepPreviousEntry(serialized, accessory.UUID, accessory.displayName, error)
        }
      }
      // Entries held for an accessory that is being registered again
      for (const [uuid, entry] of this.retained) {
        if (!accessories.has(uuid)) {
          serialized.push(entry)
        }
      }

      // Ensure directory exists (only check once, not on every save)
      if (!this.directoryEnsured) {
        const directory = dirname(this.cacheFilePath)
        await mkdir(directory, { recursive: true, mode: 0o700 })
        this.directoryEnsured = true
        log.debug(`Cache directory ensured: ${directory}`)
      }

      // Write to temporary file first (atomic write pattern to prevent corruption)
      let contents: string
      try {
        contents = JSON.stringify(serialized, null, 2)
      } catch {
        // One entry can not be written as JSON (a bigint or a circular
        // reference in a plugin's context). Find it, and save the others.
        const writable: SerializedMatterAccessory[] = []
        for (const entry of serialized) {
          try {
            JSON.stringify(entry)
            writable.push(entry)
          } catch (error) {
            this.keepPreviousEntry(writable, entry.uuid, entry.displayName, error)
          }
        }
        serialized = writable
        contents = JSON.stringify(serialized, null, 2)
      }
      // For the user that runs Homebridge only: a context often holds a token or a password of a plugin
      await writeFile(tempFilePath, contents, { encoding: 'utf-8', mode: 0o600 })

      // Atomically move temp file to final location
      await rename(tempFilePath, this.cacheFilePath)

      // Keep the in-memory copy in step with the file. The UI lists accessories
      // from it, so an accessory registered after startup was missing until a
      // restart reloaded the file, and a removed one stayed listed (#4013)
      this.cachedAccessories = new Map(serialized.map(entry => [entry.uuid, entry]))

      log.debug(`Saved ${serialized.length} Matter accessor${serialized.length === 1
        ? 'y'
        : 'ies'} to cache`)
    } catch (error: unknown) {
      const errorMessage = error instanceof Error
        ? error.message
        : String(error)
      log.error(`Failed to save Matter accessory cache: ${errorMessage}`)

      // Clean up temp file if it exists
      try {
        await rm(tempFilePath, { force: true })
      } catch (cleanupError) {
        // non-fatal: couldn't clean up temp file
        log.debug('Could not clean up temporary cache file:', cleanupError)
      }
      throw error
    }
  }

  /**
   * For an accessory that can not be saved: say which one and why (once per
   * accessory), and put the entry of its last good save in its place, so the
   * accessory is still restored at the next start.
   */
  private keepPreviousEntry(entries: SerializedMatterAccessory[], uuid: string, displayName: string, error: unknown): void {
    let previous = this.cachedAccessories.get(uuid)
    if (previous) {
      // The entry of the last good save is used only if it can still be
      // written. If a part of it was changed since (an object of it was
      // handed out and changed), one bad entry would stop the whole save.
      try {
        JSON.stringify(previous)
        entries.push(previous)
      } catch {
        previous = undefined
      }
    }
    if (!this.unsavable.has(uuid)) {
      this.unsavable.add(uuid)
      const reason = error instanceof Error
        ? error.message
        : String(error)
      log.error(`Matter accessory ${displayName} (${uuid}) can not be saved to the cache: ${reason}. ${previous
        ? 'Its last saved entry is kept.'
        : 'It is left out of the cache.'} The other accessories are saved as normal. `
        + 'The plugin has put a value in the accessory context or cluster state that can not be written as JSON.')
    }
  }

  /**
   * Get cached accessory by UUID
   */
  getCached(uuid: string): SerializedMatterAccessory | undefined {
    return this.cachedAccessories.get(uuid)
  }

  /**
   * Check if an accessory is cached
   */
  hasCached(uuid: string): boolean {
    return this.cachedAccessories.has(uuid)
  }

  /**
   * Remove an accessory from cache
   */
  removeCached(uuid: string): void {
    this.cachedAccessories.delete(uuid)
  }

  /**
   * Hold on to an accessory's cached entry while the accessory is taken off
   * the bridge to be registered again with a new structure. A save in that
   * window still writes the entry, so if the new registration fails the cache
   * keeps what it had, and the next start can restore the accessory.
   *
   * Also used for a cached accessory that could not be rebuilt at start: it
   * is not on the bridge, and every save writes the bridge's accessories, so
   * without this its entry (and the plugin's context in it) was gone after
   * the first save.
   */
  retain(uuid: string): void {
    const entry = this.cachedAccessories.get(uuid)
    if (entry) {
      this.retained.set(uuid, entry)
    }
  }

  /**
   * Let go of an entry held with retain(), once the accessory is registered
   * again or removed for good.
   *
   * @returns true if an entry was held
   */
  release(uuid: string): boolean {
    return this.retained.delete(uuid)
  }

  /**
   * Get all cached accessories as an array.
   *
   * Returns a fresh array each call (callers may mutate it freely) but does
   * not clone the per-entry SerializedMatterAccessory objects. If you only
   * need a single accessory, use getCached(uuid) — it's O(1).
   */
  getAllCached(): SerializedMatterAccessory[] {
    return [
      ...this.cachedAccessories.values(),
    ]
  }

  /**
   * Serialize a Matter accessory for storage
   */
  private serializeAccessory(accessory: InternalMatterAccessory): SerializedMatterAccessory {
    // Extract device type information (EndpointType has name and code properties)
    const deviceType = accessory.deviceType as { name?: string, code?: number }
    const deviceTypeInfo = {
      name: deviceType?.name,
      code: deviceType?.code,
      clusterFeatures: declaredClusterFeatures(accessory.deviceType),
    }

    // Serialize parts if present (excluding handlers which are functions)
    let serializedParts: SerializedMatterAccessoryPart[] | undefined
    if (accessory.parts && accessory.parts.length > 0) {
      serializedParts = accessory.parts.map((part) => {
        const partDeviceType = part.deviceType as { name?: string, code?: number }
        return {
          id: part.id,
          displayName: part.displayName,
          deviceType: {
            name: partDeviceType?.name,
            code: partDeviceType?.code,
            clusterFeatures: declaredClusterFeatures(part.deviceType),
          },
          features: structuredClone(part.features),
          clusters: structuredClone(part.clusters),
          handlerClusters: handlerClusterNames(part.handlers),
        }
      })
    }

    return {
      plugin: accessory._associatedPlugin || '',
      platform: accessory._associatedPlatform || '',
      uuid: accessory.UUID,
      displayName: accessory.displayName,
      deviceType: deviceTypeInfo,
      features: structuredClone(accessory.features),
      serialNumber: accessory.serialNumber,
      manufacturer: accessory.manufacturer,
      model: accessory.model,
      firmwareRevision: accessory.firmwareRevision,
      hardwareRevision: accessory.hardwareRevision,
      softwareVersion: accessory.softwareVersion,
      // A copy, as it is at this save. By reference, the entry kept in memory
      // was the plugin's own object: a value put in it later that can not be
      // written (a bigint) spoiled the entry of the last good save as well,
      // and from then on no accessory of the bridge was saved at all.
      context: jsonCopy(accessory.context),
      clusters: structuredClone(accessory.clusters),
      handlerClusters: handlerClusterNames(accessory.handlers),
      parts: serializedParts,
      declared: structuredClone(accessory._declared),
    }
  }
}
