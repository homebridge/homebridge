import type {
  CameraController,
  Controller,
  ControllerConstructor,
  SerializedAccessory,
  VoidCallback,
  WithUUID,
} from '@homebridge/hap-nodejs'

import type { PlatformName, PluginIdentifier } from './api.js'

import { EventEmitter } from 'node:events'

import { Accessory, AccessoryEventTypes, Categories, Service } from '@homebridge/hap-nodejs'

/**
 * The arguments of a constructor. The same as `ConstructorArgs` of HAP-NodeJS,
 * which that package does not export from its index (taking it from a file
 * inside the package would break the day the package limits what can be imported).
 */
type ConstructorArgs<C> = C extends new (...args: infer A) => any ? A : never

export type UnknownContext = Record<string, any>

export interface SerializedPlatformAccessory<T extends UnknownContext = UnknownContext> extends SerializedAccessory {
  plugin: PluginIdentifier
  platform: PlatformName
  context: T
}

/**
 * The events a plugin can listen for on a {@link PlatformAccessory}.
 *
 * This is a `const enum`. A plugin built with plain `tsc` gets the value written into its code at
 * compile time. A plugin built with `isolatedModules` or `verbatimModuleSyntax` (esbuild, tsx, swc,
 * Vite) can not use it: TypeScript reports TS2748 ("Cannot access ambient const enums"). Write the text
 * value instead, which is typed the same: `accessory.on('identify', ...)`.
 * It stays a `const enum` for now: as a normal enum, every plugin built with plain `tsc` would start
 * to import the `homebridge` package at run time.
 */
// eslint-disable-next-line no-restricted-syntax
export const enum PlatformAccessoryEvent {
  IDENTIFY = 'identify',
}

// eslint-disable-next-line ts/no-unsafe-declaration-merging
export declare interface PlatformAccessory {
  /**
   * `identify` is sent when a HomeKit controller asks the accessory to
   * identify itself. The listener is called with `paired` (whether the
   * accessory is paired) and a `callback`. The callback is there for old
   * plugins and does nothing: Homebridge answers the controller itself.
   */
  on: (event: 'identify', listener: (paired: boolean, callback: VoidCallback) => void) => this
  emit: (event: 'identify', paired?: boolean, callback?: VoidCallback) => boolean
}

// eslint-disable-next-line ts/no-unsafe-declaration-merging
export class PlatformAccessory<T extends UnknownContext = UnknownContext> extends EventEmitter {
  // somewhat ugly way to inject custom Accessory object, while not changing the publicly exposed constructor signature
  private static injectedAccessory?: Accessory

  _associatedPlugin?: PluginIdentifier // present as soon as it is registered
  _associatedPlatform?: PlatformName // not present for external accessories
  _associatedHAPAccessory: Accessory

  // ---------------- HAP Accessory mirror ----------------
  /**
   * The name of the accessory. Change it with {@link updateDisplayName}.
   *
   * For an external accessory HAP-NodeJS may add a few characters to its own
   * copy of the name when the accessory is published (to keep names on the
   * network unique). This property keeps the text the plugin gave.
   */
  displayName: string
  UUID: string
  category: Categories
  services: Service[] = []
  // ------------------------------------------------------

  /**
   * This is a way for Plugin developers to store custom data with their accessory
   */
  public context: T = {} as T // providing something to store

  constructor(displayName: string, uuid: string, category?: Categories) { // category is only useful for external accessories
    super()
    this._associatedHAPAccessory = PlatformAccessory.injectedAccessory
      ? PlatformAccessory.injectedAccessory
      : new Accessory(displayName, uuid)

    if (category) {
      this._associatedHAPAccessory.category = category
    }

    this.displayName = this._associatedHAPAccessory.displayName
    this.UUID = this._associatedHAPAccessory.UUID
    this.category = category || Categories.OTHER
    this.services = this._associatedHAPAccessory.services

    // forward identify event
    this._associatedHAPAccessory.on(AccessoryEventTypes.IDENTIFY, (paired: boolean, callback: VoidCallback) => {
      // empty callback for backwards compatibility
      this.emit(PlatformAccessoryEvent.IDENTIFY, paired, () => {})
      callback()
    })
  }

  /**
   * Change the display name of the accessory, here and on the HAP accessory.
   * An empty name is ignored.
   *
   * This does NOT change the `Name` characteristic of the
   * `AccessoryInformation` service; set that yourself when it should follow.
   * The Home app keeps the name it showed when the accessory was added.
   */
  public updateDisplayName(name: string): void {
    if (name) {
      this.displayName = name
      this._associatedHAPAccessory.displayName = name
    }
  }

  public addService(service: Service): Service
  public addService<S extends typeof Service>(serviceConstructor: S, ...constructorArgs: ConstructorArgs<S>): Service
  public addService(service: Service | typeof Service, ...constructorArgs: any[]): Service {
    // @ts-expect-error: while the HAP-NodeJS interface was refined, the underlying implementation
    //  still only operates on an any[] array. Therefore, do not require any additional checks here
    //  we force the parameter unpack with expecting a ts-error.
    return this._associatedHAPAccessory.addService(service, ...constructorArgs)
  }

  public removeService(service: Service): void {
    this._associatedHAPAccessory.removeService(service)
  }

  /**
   * Remove every service from the accessory except the ones given and the
   * `AccessoryInformation` service, which HomeKit requires and which is never removed.
   *
   * Meant for reconciling an accessory restored from the cache: after the plugin has
   * re-attached the services it still wants (with {@link getService}, {@link getServiceById}
   * or {@link addService}), this drops the stale ones. Call it from your
   * `configureAccessory` handler or later, then {@link API.updatePlatformAccessories}
   * to save the result. Keeping the accessory this way preserves its room, name and automations in HomeKit.
   *
   *
   * `ProtocolInformation` and the services of controllers are also kept. To drop
   * the services of a configured controller, use {@link removeController}.
   * Linked services are not kept automatically: list them in `keep` too.
   *
   * @param keep - The services to keep. Services that are not on this accessory are ignored.
   * @returns The services that were removed.
   */
  public keepOnlyServices(keep: Service[]): Service[] {
    const controllerServices = new Set(
      (Accessory.serialize(this._associatedHAPAccessory).controllers ?? [])
        .flatMap(controller => Object.values(controller.services)),
    )
    const removed = this._associatedHAPAccessory.services.filter(service =>
      service.UUID !== Service.AccessoryInformation.UUID
      && service.UUID !== Service.ProtocolInformation.UUID
      && !controllerServices.has(service.getServiceId())
      && !keep.includes(service),
    )
    for (const service of removed) {
      this._associatedHAPAccessory.removeService(service)
    }
    return removed
  }

  public getService<S extends WithUUID<typeof Service>>(name: string | S): Service | undefined {
    return this._associatedHAPAccessory.getService(name)
  }

  public getServiceById<S extends WithUUID<typeof Service>>(uuid: string | S, subType: string): Service | undefined {
    return this._associatedHAPAccessory.getServiceById(uuid, subType)
  }

  /**
   * Configures a new controller for the given accessory.
   * See {@link https://developers.homebridge.io/HAP-NodeJS/classes/accessory.html#configurecontroller | Accessory.configureController}.
   *
   * @param controller
   */
  public configureController(controller: Controller | ControllerConstructor): void {
    this._associatedHAPAccessory.configureController(controller)
  }

  /**
   * Removes a configured controller from the given accessory.
   * See {@link https://developers.homebridge.io/HAP-NodeJS/classes/accessory.html#removecontroller | Accessory.removeController}.
   *
   * @param controller
   */
  public removeController(controller: Controller): void {
    this._associatedHAPAccessory.removeController(controller)
  }

  /**
   * Replaces a camera's configured controller with another while Homebridge runs, for a camera whose options changed.
   * See {@link https://developers.homebridge.io/HAP-NodeJS/classes/accessory.html#replacecontroller | Accessory.replaceController}.
   *
   * @param controller
   * @param replacement
   */
  public replaceController(controller: CameraController, replacement: CameraController): void {
    this._associatedHAPAccessory.replaceController(controller, replacement)
  }

  /**
   * For Homebridge itself, not for plugins.
   *
   * Note the side effect: the `displayName` of the platform accessory is
   * copied onto the HAP accessory first, so a name a plugin assigned straight
   * to `displayName` is what gets saved.
   *
   * @private
   */
  static serialize(accessory: PlatformAccessory): SerializedPlatformAccessory {
    if (!accessory._associatedPlugin) {
      throw new Error(`Cannot serialize accessory '${accessory.displayName}' - missing associated plugin`)
    }
    if (!accessory._associatedPlatform) {
      throw new Error(`Cannot serialize accessory '${accessory.displayName}' - missing associated platform`)
    }

    accessory._associatedHAPAccessory.displayName = accessory.displayName
    return {
      plugin: accessory._associatedPlugin,
      platform: accessory._associatedPlatform,
      context: accessory.context,
      ...Accessory.serialize(accessory._associatedHAPAccessory),
    }
  }

  static deserialize(json: SerializedPlatformAccessory): PlatformAccessory {
    const accessory = Accessory.deserialize(json)

    PlatformAccessory.injectedAccessory = accessory
    const platformAccessory = new PlatformAccessory(accessory.displayName, accessory.UUID)
    PlatformAccessory.injectedAccessory = undefined

    platformAccessory._associatedPlugin = json.plugin
    platformAccessory._associatedPlatform = json.platform
    platformAccessory.context = json.context
    platformAccessory.category = json.category

    return platformAccessory
  }
}
