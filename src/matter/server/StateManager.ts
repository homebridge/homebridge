/**
 * State Manager
 *
 * Handles accessory state updates, state retrieval, command triggering,
 * and state change notifications.
 */

import type { Endpoint } from '@matter/main'
import type { EventEmitter } from 'node:events'

import type {
  InternalMatterAccessory,
  InternalMatterAccessoryPart,
} from '../types.js'

import { Logger } from '../../logger.js'
import { isInHandlerScope } from '../behaviors/handlerScope.js'
import { forgetPluginUpdate, notePluginUpdate } from '../behaviors/pluginUpdates.js'
import { deviceErrorFrom } from '../MatterError.js'
import { MatterDeviceError } from '../types.js'

const log = Logger.withPrefix('Matter/Server')

/**
 * Why a command's answer says it was not done, or undefined when it was: an
 * answer with a status other than 0 (mode change, key press, media and area
 * commands), or a vacuum's answer with an error state other than 0.
 */
function refusalIn(response: unknown): string | undefined {
  if (typeof response !== 'object' || response === null) {
    return undefined
  }
  const { status, statusText, commandResponseState } = response as {
    status?: unknown
    statusText?: unknown
    commandResponseState?: { errorStateId?: unknown, errorStateLabel?: unknown, errorStateDetails?: unknown }
  }
  if (typeof status === 'number' && status !== 0) {
    return typeof statusText === 'string' && statusText
      ? `status ${status} (${statusText})`
      : `status ${status}`
  }
  const errorStateId = commandResponseState?.errorStateId
  if (typeof errorStateId === 'number' && errorStateId !== 0) {
    const details = commandResponseState?.errorStateDetails ?? commandResponseState?.errorStateLabel
    return typeof details === 'string' && details
      ? `error state ${errorStateId} (${details})`
      : `error state ${errorStateId}`
  }
  return undefined
}

/**
 * Recursively convert bigint values to numbers. matter.js can surface int64
 * attributes (e.g. ElectricalPowerMeasurement.activePower, energy readings)
 * as bigint, which JSON.stringify cannot serialize - and state read results
 * cross the child-bridge IPC boundary as JSON. Energy values stay far below
 * Number.MAX_SAFE_INTEGER (2^53 mWh is around nine billion kWh), so the
 * conversion is lossless in practice.
 */
export function coerceBigintsToNumbers(value: unknown): unknown {
  if (typeof value === 'bigint') {
    return Number(value)
  }
  if (Array.isArray(value)) {
    return value.map(coerceBigintsToNumbers)
  }
  // Byte strings (Uint8Array) and dates pass through untouched, or the copy
  // would mangle them. A struct or bitmap is copied: matter.js keeps those in
  // the endpoint state as class instances (CumulativeEnergyImported, say), not
  // as plain objects, and a bigint inside one (its energy) broke the JSON.
  if (value && typeof value === 'object') {
    if (ArrayBuffer.isView(value) || value instanceof Date) {
      return value
    }
    const result: Record<string, unknown> = {}
    for (const [key, entry] of Object.entries(value)) {
      result[key] = coerceBigintsToNumbers(entry)
    }
    return result
  }
  return value
}

/**
 * Maps the four ElectricalEnergyMeasurement reading attributes to the shape
 * matter.js setMeasurement() expects.
 */
const ENERGY_ATTRIBUTE_MAP: Record<string, { period: 'cumulativeEnergy' | 'periodicEnergy', direction: 'imported' | 'exported' }> = {
  cumulativeEnergyImported: { period: 'cumulativeEnergy', direction: 'imported' },
  cumulativeEnergyExported: { period: 'cumulativeEnergy', direction: 'exported' },
  periodicEnergyImported: { period: 'periodicEnergy', direction: 'imported' },
  periodicEnergyExported: { period: 'periodicEnergy', direction: 'exported' },
}

/**
 * Whether a cluster command has request fields. matter.js describes each
 * command of a cluster; a command with no fields there takes no request.
 * When that description is not there, the answer is no.
 */
function commandTakesRequest(endpoint: unknown, cluster: string, command: string): boolean {
  const described = endpoint as {
    behaviors?: {
      supported?: Record<string, {
        cluster?: { commands?: Record<string, { schema?: { members?: { length?: unknown } } } | undefined> }
      } | undefined>
    }
  }
  const members = described.behaviors?.supported?.[cluster]?.cluster?.commands?.[command]?.schema?.members
  const count = members?.length
  return typeof count === 'number' && count > 0
}

export class StateManager {
  /**
   * The last command started on each endpoint. Each command runs in its own
   * transaction, and the UI sends some in pairs without waiting - a dimmable
   * light's tile sends the level, then "on". The second then reached the onOff
   * state while the first still held it, and failed with "Cannot lock ...
   * synchronously" (#4029). So commands for one endpoint run one at a time.
   */
  private readonly commandQueues = new WeakMap<object, Promise<unknown>>()

  constructor(
    private readonly accessories: Map<string, InternalMatterAccessory>,
    private readonly emitter: EventEmitter,
    private readonly getMonitoringEnabled: () => boolean,
  ) {}

  /**
   * Update the state of a Matter accessory (Plugin API)
   *
   * A plugin calls this to report what its device did, so the plugin's own
   * attribute-change handlers (fan mode, thermostat setpoints and so on) are
   * not called for it. The Homebridge UI sets these attributes through here as
   * well, to ask for a change: it passes `callHandlers` so they are.
   */
  async updateAccessoryState(
    uuid: string,
    cluster: string,
    attributes: Record<string, unknown>,
    partId?: string,
    options: { callHandlers?: boolean } = {},
  ): Promise<void> {
    const accessory = this.accessories.get(uuid)
    if (!accessory) {
      throw new MatterDeviceError(`Accessory ${uuid} not found or not registered`)
    }

    // Plugins may pass bigint for int64 attributes (e.g. energy readings).
    // Coerce once at entry: the values also land in accessory.clusters, which
    // is JSON-serialized by the accessory cache and the UI IPC channel -
    // JSON.stringify throws on bigint. matter.js accepts number for int64.
    attributes = coerceBigintsToNumbers(attributes) as Record<string, unknown>

    let targetEndpoint: Endpoint
    let targetClusters: InternalMatterAccessory['clusters'] | InternalMatterAccessoryPart['clusters']
    let displayName: string

    if (partId) {
      const part = accessory._parts?.find(p => p.id === partId)
      if (!part || !part.endpoint) {
        throw new MatterDeviceError(`Part ${partId} not found in accessory ${uuid}`)
      }
      targetEndpoint = part.endpoint
      targetClusters = part.clusters
      displayName = part.displayName || `${accessory.displayName} - ${partId}`
    } else {
      if (!accessory.endpoint) {
        throw new MatterDeviceError(`Accessory ${uuid} not registered or missing endpoint`)
      }
      targetEndpoint = accessory.endpoint
      targetClusters = accessory.clusters
      displayName = accessory.displayName
    }

    // Defer the update to avoid "read-only transaction" errors when called from handlers.
    // setImmediate is enough: it runs after the current call stack and its
    // promise jobs, so the handler's own (read-only) step has returned by then.
    const update = new Promise<void>((resolve, reject) => {
      setImmediate(async () => {
        try {
          if (cluster === 'electricalEnergyMeasurement') {
            // Energy readings must go through matter.js setMeasurement() so the
            // spec-required CumulativeEnergyMeasured / PeriodicEnergyMeasured
            // events are emitted alongside the attribute updates.
            await this.applyEnergyMeasurementUpdate(targetEndpoint, attributes)
          } else {
            const updateObject = { [cluster]: attributes }
            const noted = options.callHandlers
              ? {}
              : notePluginUpdate(targetEndpoint, cluster, attributes, (targetEndpoint.state as Record<string, Record<string, unknown> | undefined>)[cluster])
            try {
              await targetEndpoint.set(updateObject)
            } catch (error) {
              forgetPluginUpdate(targetEndpoint, cluster, noted)
              throw error
            }
          }

          // Update cached clusters object for persistence
          if (!targetClusters) {
            log.warn(`Target clusters undefined for ${displayName}, cannot cache state`)
          } else {
            if (!targetClusters[cluster]) {
              targetClusters[cluster] = {}
            }
            targetClusters[cluster] = {
              ...targetClusters[cluster],
              ...attributes,
            }
          }

          const partInfo = partId
            ? ` (part: ${partId})`
            : ''
          log.debug(`Updated ${cluster} state for ${displayName}${partInfo}:`, attributes)

          this.notifyStateChange(uuid, cluster, attributes, partId)
          resolve()
        } catch (error) {
          const partInfo = partId
            ? ` part ${partId}`
            : ''
          log.error(`Failed to update state for accessory ${uuid}${partInfo}:`, error)
          reject(deviceErrorFrom('Failed to update accessory state', error))
        }
      })
    })

    // From inside a plugin's handler the update is not waited for: the
    // command may hold the cluster's state until the handler returns, and the
    // update can only be written after that. A failure is logged above.
    if (isInHandlerScope()) {
      update.catch(() => {})
      return
    }
    return update
  }

  /**
   * Apply an ElectricalEnergyMeasurement update. Non-null energy readings are
   * routed through the matter.js setMeasurement() helper, which updates the
   * attributes and also emits the CumulativeEnergyMeasured /
   * PeriodicEnergyMeasured events the spec requires. Everything else (accuracy,
   * null clears) goes through a plain state set.
   */
  private async applyEnergyMeasurementUpdate(endpoint: Endpoint, attributes: Record<string, unknown>): Promise<void> {
    const behaviorClass = (endpoint as any).behaviors?.supported?.electricalEnergyMeasurement
    if (!behaviorClass) {
      // No EEM behavior on this endpoint - let the plain set produce the
      // same "unsupported cluster" error any other cluster would.
      await endpoint.set({ electricalEnergyMeasurement: attributes } as any)
      return
    }

    const measurement: Record<string, Record<string, unknown>> = {}
    const rest: Record<string, unknown> = {}

    for (const [key, value] of Object.entries(attributes)) {
      const mapping = ENERGY_ATTRIBUTE_MAP[key]
      if (mapping && value !== null && value !== undefined) {
        measurement[mapping.period] = { ...measurement[mapping.period], [mapping.direction]: value }
      } else {
        rest[key] = value
      }
    }

    if (Object.keys(rest).length > 0) {
      await endpoint.set({ electricalEnergyMeasurement: rest } as any)
    }

    if (Object.keys(measurement).length > 0) {
      await endpoint.act((agent: any) => agent.get(behaviorClass).setMeasurement(measurement))
    }
  }

  /**
   * Get a Matter accessory's current state
   */
  getAccessoryState(uuid: string, cluster: string, partId?: string): Record<string, unknown> | undefined {
    const accessory = this.accessories.get(uuid)
    if (!accessory) {
      log.debug(`Accessory ${uuid} not found`)
      return undefined
    }

    let targetEndpoint: Endpoint
    let displayName: string

    if (partId) {
      const part = accessory._parts?.find(p => p.id === partId)
      if (!part || !part.endpoint) {
        log.debug(`Part ${partId} not found in accessory ${uuid}`)
        return undefined
      }
      targetEndpoint = part.endpoint
      displayName = part.displayName || `${accessory.displayName} - ${partId}`
    } else {
      if (!accessory.endpoint) {
        log.debug(`Accessory ${uuid} not registered or missing endpoint`)
        return undefined
      }
      targetEndpoint = accessory.endpoint
      displayName = accessory.displayName
    }

    try {
      const clusterState = (targetEndpoint.state as Record<string, Record<string, unknown> | undefined> | undefined)?.[cluster]
      if (!clusterState) {
        log.debug(`Cluster '${cluster}' not found on ${displayName}. Available: ${Object.keys(targetEndpoint.state ?? {}).join(', ')}`)
        return undefined
      }

      // matter.js lists every attribute of a cluster's state as a plain entry
      const result: Record<string, unknown> = {}
      for (const [key, value] of Object.entries(clusterState)) {
        if (!key.startsWith('_') && !key.startsWith('$') && typeof value !== 'function' && value !== undefined) {
          result[key] = coerceBigintsToNumbers(value)
        }
      }

      if (Object.keys(result).length === 0) {
        log.debug(`Cluster ${cluster} found but no readable properties on accessory ${accessory.displayName}`)
        return undefined
      }

      return result
    } catch (error) {
      log.error(`Failed to get state for accessory ${uuid}:`, error)
      return undefined
    }
  }

  /**
   * Trigger a command on a Matter accessory
   */
  async triggerCommand(
    uuid: string,
    cluster: string,
    command: string,
    args?: Record<string, unknown>,
    partId?: string,
  ): Promise<void> {
    const accessory = this.accessories.get(uuid)
    if (!accessory) {
      throw new MatterDeviceError(`Accessory ${uuid} not found or not registered`)
    }

    let targetEndpoint: any
    let displayName: string

    if (partId) {
      const part = accessory._parts?.find(p => p.id === partId)
      if (!part || !part.endpoint) {
        throw new MatterDeviceError(`Part ${partId} not found in accessory ${uuid}`)
      }
      targetEndpoint = part.endpoint
      displayName = part.displayName || `${accessory.displayName} - ${partId}`
    } else {
      if (!accessory.endpoint) {
        throw new MatterDeviceError(`Accessory ${uuid} not registered or missing endpoint`)
      }
      targetEndpoint = accessory.endpoint
      displayName = accessory.displayName
    }

    try {
      const partInfo = partId
        ? ` (part: ${partId})`
        : ''
      log.debug(`Triggering command ${cluster}.${command} for ${displayName}${partInfo}`, args)

      const previous = this.commandQueues.get(targetEndpoint) ?? Promise.resolve()
      // matter.js looks the command up and runs it in a context of its own.
      // It fails for a cluster the endpoint does not have and for a command
      // the cluster does not implement.
      //
      // Over Matter, a command that has request fields always arrives with a
      // request object, also when every field is left out. The same holds
      // here, so a handler can read its request whether the command came
      // from a controller or from the UI. A command with no request (on,
      // off, stop and so on) gets none.
      const request = args && Object.keys(args).length > 0
        ? args
        : commandTakesRequest(targetEndpoint, cluster, command)
          ? {}
          : undefined
      const run = previous.catch(() => {}).then(() => targetEndpoint.commandsOf(cluster)[command](request))
      this.commandQueues.set(targetEndpoint, run)
      let response: unknown
      try {
        response = await run
      } finally {
        if (this.commandQueues.get(targetEndpoint) === run) {
          this.commandQueues.delete(targetEndpoint)
        }
      }
      // Some commands do not fail but answer that they can not be done (a
      // vacuum sent home from its dock, a mode it does not have). The UI was
      // told such a command worked.
      const refusal = refusalIn(response)
      if (refusal) {
        throw new MatterDeviceError(`${cluster}.${command} was refused: ${refusal}`)
      }

      log.debug(`Command ${cluster}.${command} succeeded for ${displayName}${partInfo}`)
    } catch (error) {
      const partInfo = partId
        ? ` part ${partId}`
        : ''
      log.error(`Failed to trigger command for accessory ${uuid}${partInfo}:`, error)
      throw deviceErrorFrom('Failed to trigger command', error)
    }
  }

  /**
   * Notify that an accessory's state has changed
   */
  notifyStateChange(uuid: string, cluster: string, state: Record<string, unknown>, partId?: string): void {
    if (!this.getMonitoringEnabled()) {
      return
    }

    // What listens sends the state on as JSON (to the UI, and from a child
    // bridge to the main process), and JSON has no bigint. matter.js gives an
    // energy reading as one. Sending it threw, inside the change that was
    // being reported: the command that made the change failed, although the
    // plugin had carried it out.
    this.emitter.emit('stateChange', {
      uuid,
      cluster,
      state: coerceBigintsToNumbers(state) as Record<string, unknown>,
      partId,
    })
  }
}
