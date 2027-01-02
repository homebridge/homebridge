import type {
  AccessoryIdentifier,
  AccessoryName,
  AccessoryPluginConstructor,
  API,
  DynamicPlatformPlugin,
  PlatformIdentifier,
  PlatformName,
  PlatformPluginConstructor,
  PluginIdentifier,
  PluginInitializer,
  PluginName,
} from './api.js'
import type { PackageJSON } from './pluginManager.js'

import assert from 'node:assert'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'

import { satisfies } from 'semver'

import { Logger } from './logger.js'
import { PluginManager } from './pluginManager.js'
import getVersion from './version.js'

const log = Logger.internal

/**
 * Represents a loaded Homebridge plugin.
 */
/**
 * The entry file a package's `exports` field gives for importing the package
 * itself, or undefined when it names none (it only lists sub-paths, say).
 *
 * `exports` may be a string, a list of fallbacks, a map of sub-paths (keys
 * that start with a dot, where "." is the package itself) or a map of
 * conditions, and conditions may be nested to any depth, see
 * https://nodejs.org/api/packages.html#package-entry-points
 */
function entryFromExports(exports: unknown): string | undefined {
  if (typeof exports === 'string') {
    return exports
  }

  if (Array.isArray(exports)) {
    for (const fallback of exports) {
      const entry = entryFromExports(fallback)
      if (entry) {
        return entry
      }
    }
    return undefined
  }

  if (typeof exports !== 'object' || exports === null) {
    return undefined
  }

  const map = exports as Record<string, unknown>
  if (Object.keys(map).some(key => key.startsWith('.'))) {
    // a map of sub-paths: only "." is the package's own entry
    return entryFromExports(map['.'])
  }

  // a map of conditions, in the order Homebridge has always preferred them
  for (const condition of ['import', 'require', 'node', 'default']) {
    const entry = entryFromExports(map[condition])
    if (entry) {
      return entry
    }
  }
  return undefined
}

export class Plugin {
  private readonly pluginName: PluginName
  private readonly scope?: string // npm package scope
  private readonly pluginPath: string // like "/usr/local/lib/node_modules/homebridge-lockitron"
  public disabled = false // mark the plugin as disabled

  // ------------------ package.json content ------------------
  readonly version: string
  private readonly main: string
  private loadContext?: { // used to store data for a limited time until the load method is called, will be reset afterward
    engines?: Record<string, string>
    dependencies?: Record<string, string>
  }
  // ----------------------------------------------------------

  private pluginInitializer?: PluginInitializer // default exported function from the plugin that initializes it
  private readonly registeredAccessories: Map<AccessoryName, AccessoryPluginConstructor> = new Map()
  private readonly registeredPlatforms: Map<PlatformName, PlatformPluginConstructor> = new Map()
  private readonly activeDynamicPlatforms: Map<PlatformName, DynamicPlatformPlugin[]> = new Map()

  constructor(name: PluginName, path: string, packageJSON: PackageJSON, scope?: string) {
    this.pluginName = name
    this.scope = scope
    this.pluginPath = path
    this.version = packageJSON.version || '0.0.0'
    this.main = ''

    // figure out the main module
    // exports is available - https://nodejs.org/api/packages.html#package-entry-points
    this.main = entryFromExports(packageJSON.exports) ?? ''

    // exports search was not successful, fallback to package.main, using index.js as fallback
    if (!this.main) {
      this.main = packageJSON.main || './index.js'
    }

    // A plugin may name its Homebridge version in `peerDependencies` only. Take it from there when
    // `engines` has none. (The caller's package.json object is left as it is.)
    let engines = packageJSON.engines
    if (packageJSON.peerDependencies && !engines?.homebridge) {
      engines = { ...engines, homebridge: packageJSON.peerDependencies.homebridge }
    }

    this.loadContext = {
      engines,
      dependencies: packageJSON.dependencies,
    }
  }

  public getPluginIdentifier(): PluginIdentifier { // return full plugin name with scope prefix
    return (this.scope
      ? `${this.scope}/`
      : '') + this.pluginName
  }

  public getPluginPath(): string {
    return this.pluginPath
  }

  public registerAccessory(name: AccessoryName, constructor: AccessoryPluginConstructor): void {
    if (this.registeredAccessories.has(name)) {
      throw new Error(`Plugin '${this.getPluginIdentifier()}' tried to register an accessory '${name}' which has already been registered!`)
    }

    if (!this.disabled) {
      log.info('Registering accessory \'%s\'', `${this.getPluginIdentifier()}.${name}`)
    }

    this.registeredAccessories.set(name, constructor)
  }

  public registerPlatform(name: PlatformName, constructor: PlatformPluginConstructor): void {
    if (this.registeredPlatforms.has(name)) {
      throw new Error(`Plugin '${this.getPluginIdentifier()}' tried to register a platform '${name}' which has already been registered!`)
    }

    if (!this.disabled) {
      log.info('Registering platform \'%s\'', `${this.getPluginIdentifier()}.${name}`)
    }

    this.registeredPlatforms.set(name, constructor)
  }

  public getAccessoryConstructor(accessoryIdentifier: AccessoryIdentifier | AccessoryName): AccessoryPluginConstructor {
    const name: AccessoryName = PluginManager.getAccessoryName(accessoryIdentifier)

    const constructor = this.registeredAccessories.get(name)
    if (!constructor) {
      throw new Error(`The requested accessory '${name}' was not registered by the plugin '${this.getPluginIdentifier()}'.`)
    }

    return constructor
  }

  /**
   * The constructor of a platform this plugin registered.
   *
   * @param platformIdentifier the name of the platform, with or without the name of the plugin
   * @param forChildBridge the block that asks for it runs on a child bridge. That is a second
   * process with an instance of its own, so a platform that is active in this process is no
   * reason to refuse it. Without this, the same platform on the main bridge and on a child
   * bridge worked when the child bridge block came first in the config, and not the other way round.
   */
  public getPlatformConstructor(platformIdentifier: PlatformIdentifier | PlatformName, forChildBridge = false): PlatformPluginConstructor {
    const name: PlatformName = PluginManager.getPlatformName(platformIdentifier)

    const constructor = this.registeredPlatforms.get(name)
    if (!constructor) {
      throw new Error(`The requested platform '${name}' was not registered by the plugin '${this.getPluginIdentifier()}'.`)
    }

    // If it's a dynamic platform plugin, ensure it's not enabled multiple times.
    if (!forChildBridge && this.activeDynamicPlatforms.has(name)) {
      throw new Error(`The dynamic platform ${name} from the plugin ${this.getPluginIdentifier()} is configured `
        + 'multiple times in your config.json.')
    }

    return constructor
  }

  public assignDynamicPlatform(platformIdentifier: PlatformIdentifier | PlatformName, platformPlugin: DynamicPlatformPlugin): void {
    const name: PlatformName = PluginManager.getPlatformName(platformIdentifier)

    let platforms = this.activeDynamicPlatforms.get(name)
    if (!platforms) {
      platforms = []
      this.activeDynamicPlatforms.set(name, platforms)
    }

    // the last platform published should be at the first position for easy access
    // we just try to mimic pre 1.0.0 behavior
    platforms.unshift(platformPlugin)
  }

  public getUniqueActiveDynamicPlatform(): DynamicPlatformPlugin | undefined {
    const platforms = [
      ...this.activeDynamicPlatforms.values(),
    ].flat()
    return platforms.length === 1
      ? platforms[0]
      : undefined
  }

  public getActiveDynamicPlatform(platformName: PlatformName): DynamicPlatformPlugin | undefined {
    const platforms = this.activeDynamicPlatforms.get(platformName)
    // we always use the last registered
    return platforms && platforms[0]
  }

  public async load(): Promise<void> {
    const context = this.loadContext
    assert(context, 'Reached illegal state. Plugin state is undefined!')
    this.loadContext = undefined // free up memory

    // pluck out the Homebridge version requirement
    if (!context.engines || !context.engines.homebridge) {
      throw new Error(`Plugin ${this.pluginPath} does not contain the 'homebridge' package in 'engines'.`)
    }

    const versionRequired = context.engines.homebridge
    const nodeVersionRequired = context.engines.node

    // make sure the version is satisfied by the currently running version of Homebridge
    if (!satisfies(getVersion(), versionRequired, { includePrerelease: true })) {
      // a warning on purpose, not an error: many plugins declare a range that is narrower than what they run on
      log.warn(`The plugin "${this.getPluginIdentifier()}" requires a Homebridge version of ${versionRequired} which does \
not satisfy the current Homebridge version of v${getVersion()}. You may need to update this plugin (or Homebridge) to a newer version. \
You may face unexpected issues or stability problems running this plugin.`)
    }

    // make sure the version is satisfied by the currently running version of Node
    if (nodeVersionRequired && !satisfies(process.version, nodeVersionRequired)) {
      log.warn(`The plugin "${this.getPluginIdentifier()}" requires a Node.js version of ${nodeVersionRequired} which does \
not satisfy the current Node.js version of ${process.version}. You may need to upgrade your installation of Node.js - see https://homebridge.io/w/JTKEF`)
    }

    const dependencies = context.dependencies || {}
    if (dependencies.homebridge || dependencies['hap-nodejs'] || dependencies['@homebridge/hap-nodejs']) {
      log.error(`The plugin "${this.getPluginIdentifier()}" defines 'homebridge' and/or 'hap-nodejs' in their 'dependencies' section, \
meaning they carry an additional copy of homebridge and hap-nodejs. This not only wastes disk space, but also can cause \
major incompatibility issues and thus is considered bad practice. Please inform the developer to update their plugin!`)
    }

    // Find the file the way require() does: a main with no extension gets
    // ".js", and a main that is a folder gives its index.js. import() does
    // neither, so a CommonJS plugin with `"main": "dist/index"` or
    // `"main": "dist"`, which loaded on Homebridge 1, would fail here. When the
    // file can not be found the path is used as it is, and import() says why.
    let mainPath = join(this.pluginPath, this.main)
    try {
      mainPath = createRequire(join(this.pluginPath, 'package.json')).resolve(mainPath)
    } catch {
      // import() below reports the missing file
    }

    // try to import it and grab the exported initialization hook
    // pathToFileURL(specifier).href to turn a path into a "file url"
    // see https://github.com/nodejs/node/issues/31710
    const pluginModule: Record<string, unknown> = await import(pathToFileURL(mainPath).href)
    // a CommonJS plugin built from ESM source puts its initializer on `default.default`
    const pluginModules = pluginModule.default as (PluginInitializer & { default?: unknown }) | Record<string, unknown> | undefined

    if (typeof pluginModules === 'function') {
      this.pluginInitializer = pluginModules
    } else if (pluginModules && typeof pluginModules.default === 'function') {
      this.pluginInitializer = pluginModules.default as PluginInitializer
    } else {
      // Be specific about what we found instead of just "doesn't export an
      // initializer". Helps plugin authors and users diagnose ESM/CJS
      // shape mismatches at a glance.
      const exportedKeys = pluginModule && typeof pluginModule === 'object'
        ? Object.keys(pluginModule).filter(k => k !== 'default').slice(0, 10)
        : []
      const defaultKeys = pluginModules && typeof pluginModules === 'object'
        ? Object.keys(pluginModules).slice(0, 10)
        : []
      const defaultKeysStr = defaultKeys.length > 0
        ? ` with keys [${defaultKeys.join(', ')}]`
        : ''
      const exportedKeysStr = exportedKeys.length > 0
        ? `; named exports: [${exportedKeys.join(', ')}]`
        : ''
      throw new Error(
        `Plugin ${this.pluginPath} does not export an initializer function from ${this.main}. Found default export of type '${typeof pluginModules}'${defaultKeysStr}${exportedKeysStr}. The plugin must default-export a function that takes the homebridge api object.`,
      )
    }
  }

  public initialize(api: API): void | Promise<void> {
    if (!this.pluginInitializer) {
      throw new Error('Tried to initialize a plugin which hasn\'t been loaded yet!')
    }

    return this.pluginInitializer(api)
  }
}
