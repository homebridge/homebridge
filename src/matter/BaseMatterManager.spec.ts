import type { PluginManager } from '../pluginManager.js'
import type { InternalMatterAccessory } from './types.js'

import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { Logger } from '../logger.js'
import { User } from '../user.js'
import { generate } from '../util/mac.js'
import { BaseMatterManager } from './BaseMatterManager.js'
import { MatterServer } from './server.js'

// Concrete implementation for testing abstract class
class TestMatterManager extends BaseMatterManager {
  constructor(pluginManager: PluginManager) {
    super(pluginManager)
  }

  // Expose protected members for testing
  public getMatterServer(): MatterServer | undefined {
    return this.matterServer
  }

  public getExternalMatterServers(): Map<string, MatterServer> {
    return this.externalMatterServers
  }

  public setMatterServer(server: MatterServer): void {
    this.matterServer = server
  }

  public addExternalServer(uuid: string, server: MatterServer): void {
    this.externalMatterServers.set(uuid, server)
  }
}

describe('baseMatterManager', () => {
  let manager: TestMatterManager
  let mockPluginManager: PluginManager
  let mockMatterServer: MatterServer
  let mockExternalServer: MatterServer

  beforeEach(() => {
    // Create mock plugin manager
    mockPluginManager = {
      getPlugin: vi.fn(),
      getPluginByActiveDynamicPlatform: vi.fn(),
      didPluginFail: vi.fn().mockReturnValue(false),
    } as any

    // Create mock Matter servers
    mockMatterServer = {
      triggerCommand: vi.fn().mockResolvedValue(undefined),
      updateAccessoryState: vi.fn().mockResolvedValue(undefined),
      getAccessoryState: vi.fn().mockReturnValue(undefined),
      // getAccessoryInfo is used by handleTriggerCommand /
      // handleUpdateAccessoryState as a cheap ownership probe — return a
      // truthy stub by default so the existing routing tests still hit the
      // success path. Individual tests override this to model "not owned".
      getAccessoryInfo: vi.fn().mockReturnValue({ uuid: 'mock' }),
      notifyStateChange: vi.fn(),
      enableStateMonitoring: vi.fn(),
      disableStateMonitoring: vi.fn(),
      registerPlatformAccessories: vi.fn().mockResolvedValue([]),
      updatePlatformAccessories: vi.fn().mockResolvedValue(undefined),
      unregisterPlatformAccessories: vi.fn().mockResolvedValue(undefined),
      unregisterAccessory: vi.fn().mockResolvedValue(undefined),
      getAllCachedAccessories: vi.fn().mockReturnValue([]),
      stop: vi.fn().mockResolvedValue(undefined),
    } as any

    mockExternalServer = {
      triggerCommand: vi.fn().mockResolvedValue(undefined),
      updateAccessoryState: vi.fn().mockResolvedValue(undefined),
      getAccessoryState: vi.fn().mockReturnValue(undefined),
      notifyStateChange: vi.fn(),
      enableStateMonitoring: vi.fn(),
      disableStateMonitoring: vi.fn(),
      updatePlatformAccessories: vi.fn().mockResolvedValue(undefined),
      stop: vi.fn().mockResolvedValue(undefined),
    } as any

    manager = new TestMatterManager(mockPluginManager)
  })

  describe('hasActiveMatter (base default)', () => {
    it('is false before a bridge MatterServer is created', () => {
      expect(manager.hasActiveMatter()).toBe(false)
    })

    it('is true once a bridge MatterServer is set', () => {
      manager.setMatterServer(mockMatterServer)
      expect(manager.hasActiveMatter()).toBe(true)
    })
  })

  describe('isBridgeServerStarting', () => {
    it('is false when no bridge MatterServer exists', () => {
      expect(manager.isBridgeServerStarting()).toBe(false)
    })

    it('is false once the server is running', () => {
      manager.setMatterServer({
        isServerRunning: () => true,
        isDeferredPreOnline: () => false,
      } as any)
      expect(manager.isBridgeServerStarting()).toBe(false)
    })

    it('is true while the server is still starting (not running, not deferred)', () => {
      manager.setMatterServer({
        isServerRunning: () => false,
        isDeferredPreOnline: () => false,
      } as any)
      expect(manager.isBridgeServerStarting()).toBe(true)
    })

    it('is false while deliberately offline in deferOnline mode, so registrations are accepted', () => {
      // The deadlock this guards against: if registrations were rejected while
      // the deferred node is offline, the settle signal would never fire and
      // the node would come online with no accessories.
      manager.setMatterServer({
        isServerRunning: () => false,
        isDeferredPreOnline: () => true,
      } as any)
      expect(manager.isBridgeServerStarting()).toBe(false)
    })

    it('treats a constructed but not yet built deferred server as starting (real isDeferredPreOnline)', () => {
      // Exercises the real method, not a stub: between `new MatterServer()`
      // and start() building the node, deferOnline is already set but no
      // aggregator exists yet. Registrations in that gap must be rejected as
      // "starting", or they would hit the silent-drop path from #3970.
      const server = new MatterServer({ uniqueId: 'test-bridge', deferOnline: true })
      manager.setMatterServer(server as any)
      expect(server.isDeferredPreOnline()).toBe(false)
      expect(manager.isBridgeServerStarting()).toBe(true)

      // Once start() has built the aggregator, the defer window opens...
      ;(server as any).aggregator = {}
      expect(server.isDeferredPreOnline()).toBe(true)
      expect(manager.isBridgeServerStarting()).toBe(false)

      // ...and once the node is online, normal behaviour resumes
      // (running, so no longer "starting" either).
      ;(server as any).isRunning = true
      expect(server.isDeferredPreOnline()).toBe(false)
      expect(manager.isBridgeServerStarting()).toBe(false)
    })
  })

  describe('hasBridgeServerStopped', () => {
    it('is false when there is no bridge server, and for a server that never stopped', () => {
      expect(manager.hasBridgeServerStopped()).toBe(false)

      manager.setMatterServer(new MatterServer({ uniqueId: 'test-bridge' }) as any)
      expect(manager.hasBridgeServerStopped()).toBe(false)
    })

    it('is true after matter.js shut the server down, also for a child bridge that starts its server late', () => {
      const server = new MatterServer({ uniqueId: 'test-bridge', deferOnline: true })
      manager.setMatterServer(server as any)
      ;(server as any).aggregator = {}
      ;(server as any).isRunning = true

      // what the lifecycle does when the node goes offline unasked
      const deps = (server as any).getLifecycleDeps()
      deps.setIsRunning(false)
      deps.noteStoppedByItself()

      expect(manager.hasBridgeServerStopped()).toBe(true)
      // not the "waiting for registrations" window, where registrations are accepted
      expect(server.isDeferredPreOnline()).toBe(false)
    })
  })

  describe('handleTriggerCommand', () => {
    it('should route commands to external server if accessory is external', async () => {
      const uuid = 'test-uuid'
      manager.addExternalServer(uuid, mockExternalServer)

      await manager.handleTriggerCommand(uuid, 'onOff', { onOff: true })

      expect(mockExternalServer.triggerCommand).toHaveBeenCalledWith(uuid, 'onOff', 'on', undefined, undefined)
    })

    it('should route commands to main server if accessory is not external', async () => {
      const uuid = 'test-uuid'
      manager.setMatterServer(mockMatterServer)

      await manager.handleTriggerCommand(uuid, 'onOff', { onOff: true })

      expect(mockMatterServer.triggerCommand).toHaveBeenCalledWith(uuid, 'onOff', 'on', undefined, undefined)
    })

    it('refuses a value Matter does not allow, and does not pass it on to the plugin', async () => {
      manager.setMatterServer(mockMatterServer)

      await expect(manager.handleTriggerCommand('test-uuid', 'levelControl', { currentLevel: 'abc' }))
        .rejects
        .toThrow('levelControl.currentLevel must be a number from 0 to 254, but it is the text "abc"')

      expect(mockMatterServer.triggerCommand).not.toHaveBeenCalled()
      expect(mockMatterServer.updateAccessoryState).not.toHaveBeenCalled()
    })

    it('should throw error if accessory not found on any server', async () => {
      await expect(manager.handleTriggerCommand('unknown-uuid', 'onOff', { onOff: true }))
        .rejects
        .toThrow('Accessory unknown-uuid not found on this bridge')
    })

    it('throws MatterAccessoryNotOnBridgeError so callers can identify the routing miss by class', async () => {
      const { MatterAccessoryNotOnBridgeError, MatterDeviceError } = await import('./types.js')
      const trigger = manager.handleTriggerCommand('unknown-uuid', 'onOff', { onOff: true })
      // The dispatcher in ChildBridgeMatterMessageHandler relies on `instanceof`
      // to swallow this kind of "not my accessory" error silently — bind that
      // contract in a test so future rewording of the message doesn't quietly
      // break it.
      await expect(trigger).rejects.toBeInstanceOf(MatterAccessoryNotOnBridgeError)
      // Should also remain a MatterDeviceError for any consumer that still
      // checks the broader category.
      const second = manager.handleTriggerCommand('unknown-uuid', 'onOff', { onOff: true })
      await expect(second).rejects.toBeInstanceOf(MatterDeviceError)
    })

    it('handleUpdateAccessoryState also throws the typed sentinel', async () => {
      const { MatterAccessoryNotOnBridgeError } = await import('./types.js')
      const update = manager.handleUpdateAccessoryState('unknown-uuid', 'onOff', { onOff: true })
      await expect(update).rejects.toBeInstanceOf(MatterAccessoryNotOnBridgeError)
    })

    it('throws the routing sentinel when matterServer exists but does not own the UUID', async () => {
      // Models the "non-owner matter-enabled child bridge" case: the bridge
      // has a Matter server, but the UUID belongs to a different bridge.
      // Without an ownership probe we'd delegate to triggerCommand and let
      // StateManager throw a plain MatterDeviceError("not found or not
      // registered") that the dispatcher surfaces as a real error from
      // every non-owner child.
      const { MatterAccessoryNotOnBridgeError } = await import('./types.js')
      manager.setMatterServer(mockMatterServer)
      ;(mockMatterServer.getAccessoryInfo as any).mockReturnValue(undefined)

      await expect(manager.handleTriggerCommand('foreign-uuid', 'onOff', { onOff: true }))
        .rejects
        .toBeInstanceOf(MatterAccessoryNotOnBridgeError)
      expect(mockMatterServer.triggerCommand).not.toHaveBeenCalled()
    })

    it('says "not mine" for a cluster with no command mapping when it does not have the accessory', async () => {
      // closureControl has no mapping, and asking for one throws. A bridge
      // that does not have the accessory must not report that error: the
      // bridge that has it will.
      const { MatterAccessoryNotOnBridgeError } = await import('./types.js')
      manager.setMatterServer(mockMatterServer)
      ;(mockMatterServer.getAccessoryInfo as any).mockReturnValue(undefined)

      await expect(manager.handleTriggerCommand('foreign-uuid', 'closureControl', { mainState: 0 }))
        .rejects
        .toBeInstanceOf(MatterAccessoryNotOnBridgeError)
    })

    it('reports a cluster with no command mapping on the bridge that has the accessory', async () => {
      manager.setMatterServer(mockMatterServer)

      await expect(manager.handleTriggerCommand('test-uuid', 'closureControl', { mainState: 0 }))
        .rejects
        .toThrow('Command mapping not implemented for cluster: closureControl')
    })

    it('handleUpdateAccessoryState throws sentinel when matterServer does not own the UUID', async () => {
      const { MatterAccessoryNotOnBridgeError } = await import('./types.js')
      manager.setMatterServer(mockMatterServer)
      ;(mockMatterServer.getAccessoryInfo as any).mockReturnValue(undefined)

      await expect(manager.handleUpdateAccessoryState('foreign-uuid', 'onOff', { onOff: true }))
        .rejects
        .toBeInstanceOf(MatterAccessoryNotOnBridgeError)
      expect(mockMatterServer.updateAccessoryState).not.toHaveBeenCalled()
    })

    // Fan mode has no command: the UI's request is an attribute write. It is
    // marked as asked for, so the plugin's change handler is called (a plugin's
    // own state report through the same method does not call it).
    it('asks for the plugin handlers when a ui request is an attribute write', async () => {
      const uuid = 'test-uuid'
      manager.setMatterServer(mockMatterServer)
      manager.addExternalServer('external-uuid', mockExternalServer)

      await manager.handleTriggerCommand(uuid, 'fanControl', { fanMode: 3 })
      await manager.handleTriggerCommand('external-uuid', 'fanControl', { fanMode: 3 })

      expect(mockMatterServer.updateAccessoryState).toHaveBeenCalledWith(uuid, 'fanControl', { fanMode: 3 }, undefined, { callHandlers: true })
      expect(mockExternalServer.updateAccessoryState).toHaveBeenCalledWith('external-uuid', 'fanControl', { fanMode: 3 }, undefined, { callHandlers: true })
    })

    it('should support partId parameter', async () => {
      const uuid = 'test-uuid'
      manager.setMatterServer(mockMatterServer)

      await manager.handleTriggerCommand(uuid, 'onOff', { onOff: true }, 'outlet-2')

      expect(mockMatterServer.triggerCommand).toHaveBeenCalledWith(uuid, 'onOff', 'on', undefined, 'outlet-2')
    })
  })

  describe('handleUpdateAccessoryState', () => {
    it('should route state updates to external server', async () => {
      const uuid = 'test-uuid'
      manager.addExternalServer(uuid, mockExternalServer)

      await manager.handleUpdateAccessoryState(uuid, 'levelControl', { currentLevel: 200 })

      expect(mockExternalServer.updateAccessoryState).toHaveBeenCalledWith(uuid, 'levelControl', { currentLevel: 200 }, undefined)
    })

    it('should route state updates to main server', async () => {
      const uuid = 'test-uuid'
      manager.setMatterServer(mockMatterServer)

      await manager.handleUpdateAccessoryState(uuid, 'levelControl', { currentLevel: 200 })

      expect(mockMatterServer.updateAccessoryState).toHaveBeenCalledWith(uuid, 'levelControl', { currentLevel: 200 }, undefined)
    })

    it('should throw error if accessory not found', async () => {
      await expect(manager.handleUpdateAccessoryState('unknown-uuid', 'onOff', { onOff: true }))
        .rejects
        .toThrow('Accessory unknown-uuid not found on this bridge')
    })
  })

  describe('enableStateMonitoring', () => {
    it('should enable monitoring on main server', () => {
      manager.setMatterServer(mockMatterServer)
      manager.enableStateMonitoring()
      expect(mockMatterServer.enableStateMonitoring).toHaveBeenCalled()
    })

    it('should enable monitoring on all external servers', () => {
      manager.addExternalServer('uuid-1', mockExternalServer)
      manager.addExternalServer('uuid-2', mockExternalServer)

      manager.enableStateMonitoring()

      expect(mockExternalServer.enableStateMonitoring).toHaveBeenCalledTimes(2)
    })

    it('should not throw if no servers exist', () => {
      expect(() => manager.enableStateMonitoring()).not.toThrow()
    })
  })

  describe('disableStateMonitoring', () => {
    it('should disable monitoring on main server', () => {
      manager.setMatterServer(mockMatterServer)
      manager.disableStateMonitoring()
      expect(mockMatterServer.disableStateMonitoring).toHaveBeenCalled()
    })

    it('should disable monitoring on all external servers', () => {
      manager.addExternalServer('uuid-1', mockExternalServer)
      manager.addExternalServer('uuid-2', mockExternalServer)

      manager.disableStateMonitoring()

      expect(mockExternalServer.disableStateMonitoring).toHaveBeenCalledTimes(2)
    })
  })

  describe('handleRegisterPlatformAccessories', () => {
    it('should register accessories on main server', async () => {
      manager.setMatterServer(mockMatterServer)

      const accessories: InternalMatterAccessory[] = [
        { UUID: 'test-1', displayName: 'Test 1' } as any,
        { UUID: 'test-2', displayName: 'Test 2' } as any,
      ]

      await manager.handleRegisterPlatformAccessories('test-plugin', 'TestPlatform', accessories)

      expect(mockMatterServer.registerPlatformAccessories).toHaveBeenCalledWith('test-plugin', 'TestPlatform', accessories)
    })

    it('warns, as a HAP registration does, when the platform name is not one the plugin has', async () => {
      manager.setMatterServer(mockMatterServer)
      const warn = vi.spyOn(Logger.withPrefix('Matter/BaseManager'), 'warn').mockImplementation(() => {})
      ;(mockPluginManager.getPlugin as ReturnType<typeof vi.fn>).mockReturnValue({
        getActiveDynamicPlatform: (name: string) => (name === 'TestPlatform'
          ? {}
          : undefined),
      })

      await manager.handleRegisterPlatformAccessories('test-plugin', 'TestPlatform', [])
      expect(warn).not.toHaveBeenCalled()

      await manager.handleRegisterPlatformAccessories('test-plugin', 'WrongName', [])
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('\'WrongName\'. The platform couldn\'t be found'))
      // the accessories are still registered, as on the HAP side
      expect(mockMatterServer.registerPlatformAccessories).toHaveBeenCalledTimes(2)
      warn.mockRestore()
    })

    it('should log warning if server not running', async () => {
      const accessories: InternalMatterAccessory[] = [
        { UUID: 'test-1', displayName: 'Test 1' } as any,
      ]
      // No matterServer set: resolves without throwing (logs a warning, and names the accessories).
      await expect(manager.handleRegisterPlatformAccessories('test-plugin', 'TestPlatform', accessories)).resolves.toEqual([
        { UUID: 'test-1', displayName: 'Test 1', reason: 'The Matter server of this bridge is not running' },
      ])
    })
  })

  describe('handleUpdatePlatformAccessories', () => {
    it('should route accessories to external servers', async () => {
      const externalUuid = 'external-1'
      manager.addExternalServer(externalUuid, mockExternalServer)
      manager.setMatterServer(mockMatterServer)

      const accessories: InternalMatterAccessory[] = [
        { UUID: externalUuid, displayName: 'External' } as any,
        { UUID: 'bridge-1', displayName: 'Bridge' } as any,
      ]

      await manager.handleUpdatePlatformAccessories(accessories)

      expect(mockExternalServer.updatePlatformAccessories).toHaveBeenCalledWith([accessories[0]])
      expect(mockMatterServer.updatePlatformAccessories).toHaveBeenCalledWith([accessories[1]])
    })

    it('should handle all external accessories', async () => {
      manager.addExternalServer('ext-1', mockExternalServer)

      const accessories: InternalMatterAccessory[] = [
        { UUID: 'ext-1', displayName: 'External 1' } as any,
      ]

      await manager.handleUpdatePlatformAccessories(accessories)

      expect(mockExternalServer.updatePlatformAccessories).toHaveBeenCalledWith(accessories)
    })

    it('should handle all bridge accessories', async () => {
      manager.setMatterServer(mockMatterServer)

      const accessories: InternalMatterAccessory[] = [
        { UUID: 'bridge-1', displayName: 'Bridge 1' } as any,
        { UUID: 'bridge-2', displayName: 'Bridge 2' } as any,
      ]

      await manager.handleUpdatePlatformAccessories(accessories)

      expect(mockMatterServer.updatePlatformAccessories).toHaveBeenCalledWith(accessories)
    })
  })

  describe('handleUnregisterPlatformAccessories', () => {
    it('should unregister accessories from main server', async () => {
      manager.setMatterServer(mockMatterServer)

      const accessories: InternalMatterAccessory[] = [
        { UUID: 'test-1', displayName: 'Test 1' } as any,
      ]

      await manager.handleUnregisterPlatformAccessories('test-plugin', 'TestPlatform', accessories)

      expect(mockMatterServer.unregisterPlatformAccessories).toHaveBeenCalledWith('test-plugin', 'TestPlatform', accessories)
    })
  })

  describe('handleUnregisterExternalAccessories', () => {
    // No test in this block may reach the real Homebridge storage folder
    beforeEach(() => {
      vi.spyOn(User, 'matterPath').mockReturnValue(join(tmpdir(), 'hb-base-manager-not-there'))
    })

    afterEach(() => {
      vi.mocked(User.matterPath).mockRestore()
    })

    it('should stop external servers and clean up storage', async () => {
      const uuid = 'external-1'
      manager.addExternalServer(uuid, mockExternalServer)

      const accessories: InternalMatterAccessory[] = [
        { UUID: uuid, displayName: 'External 1' } as any,
      ]

      // The storage folder is looked up through User.matterPath(). Point it at
      // a temporary folder: without this the test ran a real recursive delete
      // inside the Homebridge folder of whoever ran the tests.
      const matterPath = mkdtempSync(join(tmpdir(), 'hb-base-manager-'))
      vi.spyOn(User, 'matterPath').mockReturnValue(matterPath)
      const storageFolder = join(matterPath, generate(uuid).replace(/:/g, ''))
      mkdirSync(storageFolder)
      writeFileSync(join(storageFolder, 'credentials.json'), '{}')
      const otherFolder = join(matterPath, 'SOMEOTHERBRIDGE')
      mkdirSync(otherFolder)

      try {
        await manager.handleUnregisterExternalAccessories(accessories)

        expect(mockExternalServer.stop).toHaveBeenCalled()
        expect(manager.getExternalMatterServers().has(uuid)).toBe(false)
        // the accessory's own folder is removed, and nothing else
        expect(existsSync(storageFolder)).toBe(false)
        expect(existsSync(otherFolder)).toBe(true)
      } finally {
        rmSync(matterPath, { recursive: true, force: true })
      }
    })

    it('should handle non-existent accessories gracefully', async () => {
      const accessories: InternalMatterAccessory[] = [
        { UUID: 'non-existent', displayName: 'Non-existent' } as any,
      ]

      // Unknown UUID: resolves without throwing (the accessory is simply skipped).
      await expect(manager.handleUnregisterExternalAccessories(accessories)).resolves.toBeUndefined()
    })

    it('should continue unregistering if one fails', async () => {
      const uuid1 = 'external-1'
      const uuid2 = 'external-2'

      const failingServer = {
        stop: vi.fn().mockRejectedValue(new Error('Stop failed')),
      } as any

      manager.addExternalServer(uuid1, failingServer)
      manager.addExternalServer(uuid2, mockExternalServer)

      const accessories: InternalMatterAccessory[] = [
        { UUID: uuid1, displayName: 'External 1' } as any,
        { UUID: uuid2, displayName: 'External 2' } as any,
      ]

      await manager.handleUnregisterExternalAccessories(accessories)

      expect(mockExternalServer.stop).toHaveBeenCalled()
    })

    it('retains the map entry and does NOT release the port when stop() rejects (node may still be bound) (#3944)', async () => {
      // When stop() rejects the matter.js node may still be bound to its port.
      // Releasing the port could hand a still-bound port to the next publish
      // (EADDRINUSE), and dropping the map entry would discard the only handle
      // to the live node — so we deliberately retain both and move on.
      const uuid = 'external-stuck'
      const stuckServer = {
        stop: vi.fn().mockRejectedValue(new Error('close failed')),
      } as any
      manager.addExternalServer(uuid, stuckServer)

      const releaseSpy = vi.spyOn(manager as any, 'releaseExternalMatterPort')

      await manager.handleUnregisterExternalAccessories([
        { UUID: uuid, displayName: 'Stuck External' } as any,
      ])

      expect(stuckServer.stop).toHaveBeenCalled()
      // Map entry retained (not deleted) so the node keeps a handle.
      expect(manager.getExternalMatterServers().has(uuid)).toBe(true)
      // Port left reserved — never released on the close-failure path.
      expect(releaseSpy).not.toHaveBeenCalled()
    })
  })

  describe('restoreCachedAccessories', () => {
    it('should restore cached accessories', () => {
      const mockPlugin = {
        getPluginIdentifier: vi.fn().mockReturnValue('test-plugin'),
        getActiveDynamicPlatform: vi.fn().mockReturnValue({
          configureMatterAccessory: vi.fn(),
        }),
      }

      mockPluginManager.getPlugin = vi.fn().mockReturnValue(mockPlugin)

      const cachedAccessories = [
        {
          uuid: 'cached-1',
          displayName: 'Cached Light',
          plugin: 'test-plugin',
          platform: 'TestPlatform',
        },
      ]

      mockMatterServer.getAllCachedAccessories = vi.fn().mockReturnValue(cachedAccessories)
      manager.setMatterServer(mockMatterServer)

      manager.restoreCachedAccessories(false)

      expect(mockMatterServer.getAllCachedAccessories).toHaveBeenCalled()
      expect(mockPluginManager.getPlugin).toHaveBeenCalledWith('test-plugin')
      // the platform is handed the accessory, in the plugin-facing shape
      expect(mockPlugin.getActiveDynamicPlatform).toHaveBeenCalledWith('TestPlatform')
      const { configureMatterAccessory } = mockPlugin.getActiveDynamicPlatform.mock.results[0].value
      expect(configureMatterAccessory).toHaveBeenCalledTimes(1)
      expect(configureMatterAccessory).toHaveBeenCalledWith(expect.objectContaining({
        UUID: 'cached-1',
        displayName: 'Cached Light',
        context: {},
      }))
      expect(mockMatterServer.unregisterAccessory).not.toHaveBeenCalled()
    })

    it('hands the plugin a copy of the cached context, so a change to it leaves the cached entry as it was saved', async () => {
      const configureMatterAccessory = vi.fn()
      mockPluginManager.getPlugin = vi.fn().mockReturnValue({
        getPluginIdentifier: vi.fn().mockReturnValue('test-plugin'),
        getActiveDynamicPlatform: vi.fn().mockReturnValue({ configureMatterAccessory }),
      })
      const cached = {
        uuid: 'cached-1',
        displayName: 'Cached Light',
        plugin: 'test-plugin',
        platform: 'TestPlatform',
        context: {
          device: { id: 7 },
        },
      }
      mockMatterServer.getAllCachedAccessories = vi.fn().mockReturnValue([cached])
      manager.setMatterServer(mockMatterServer)

      await manager.restoreCachedAccessories(false)

      const given = configureMatterAccessory.mock.calls[0][0]
      expect(given.context).toEqual({
        device: { id: 7 },
      })
      given.context.device.counter = 10n
      expect(cached.context).toEqual({
        device: { id: 7 },
      })
    })

    it('should remove orphaned accessories when keepOrphaned is false', () => {
      mockPluginManager.getPlugin = vi.fn().mockReturnValue(null)
      mockPluginManager.getPluginByActiveDynamicPlatform = vi.fn().mockImplementation(() => {
        throw new Error('Plugin not found')
      })

      const cachedAccessories = [
        {
          uuid: 'orphaned-1',
          displayName: 'Orphaned Light',
          plugin: 'missing-plugin',
          platform: 'MissingPlatform',
        },
      ]

      mockMatterServer.getAllCachedAccessories = vi.fn().mockReturnValue(cachedAccessories)
      manager.setMatterServer(mockMatterServer)

      manager.restoreCachedAccessories(false)

      expect(mockMatterServer.unregisterAccessory).toHaveBeenCalledWith('orphaned-1')
    })

    it('should keep orphaned accessories when keepOrphaned is true', () => {
      mockPluginManager.getPlugin = vi.fn().mockReturnValue(null)
      mockPluginManager.getPluginByActiveDynamicPlatform = vi.fn().mockImplementation(() => {
        throw new Error('Plugin not found')
      })

      const cachedAccessories = [
        {
          uuid: 'orphaned-1',
          displayName: 'Orphaned Light',
          plugin: 'missing-plugin',
          platform: 'MissingPlatform',
        },
      ]

      mockMatterServer.getAllCachedAccessories = vi.fn().mockReturnValue(cachedAccessories)
      manager.setMatterServer(mockMatterServer)

      manager.restoreCachedAccessories(true)

      expect(mockMatterServer.unregisterAccessory).not.toHaveBeenCalled()
    })

    it('keeps the accessories of a plugin that failed to start, and removes those of a plugin that is gone', async () => {
      mockPluginManager.getPlugin = vi.fn().mockReturnValue(undefined)
      mockPluginManager.getPluginByActiveDynamicPlatform = vi.fn().mockReturnValue(undefined)
      mockPluginManager.didPluginFail = vi.fn((identifier: string) => identifier === 'broken-plugin')

      mockMatterServer.getAllCachedAccessories = vi.fn().mockReturnValue([
        {
          uuid: 'kept-1',
          displayName: 'Kept Light',
          plugin: 'broken-plugin',
          platform: 'BrokenPlatform',
        },
        {
          uuid: 'gone-1',
          displayName: 'Gone Light',
          plugin: 'missing-plugin',
          platform: 'MissingPlatform',
        },
      ])
      manager.setMatterServer(mockMatterServer)

      await manager.restoreCachedAccessories(false)

      expect(mockMatterServer.unregisterAccessory).toHaveBeenCalledExactlyOnceWith('gone-1')
    })
  })
})
