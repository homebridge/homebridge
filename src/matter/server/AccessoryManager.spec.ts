import type { InternalMatterAccessory, MatterAccessory } from '../types.js'
import type { AccessoryManagerDeps } from './AccessoryManager.js'

import { DescriptorServer, FixedLabelServer, PowerSourceServer } from '@matter/main/behaviors'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { Logger } from '../../logger.js'
import { BehaviorRegistry } from '../behaviors/BehaviorRegistry.js'
import { HomebridgeRvcCleanModeServer } from '../behaviors/RvcCleanModeBehavior.js'
import {
  applyElectricalMeasurementClusters,
  applyElectricalMeasurementDefaults,
  applyLevelControlLightingFloor,
  applyThermostatFeatures,
  applyWindowCoveringFeatures,
  detectBehaviorFeatures,
  detectElectricalMeasurementClusters,
  detectThermostatFeatures,
  detectWindowCoveringFeatures,
  determineColorControlFeaturesFromClusters,
  determineColorControlFeaturesFromHandlers,
  isWindowCoveringComposed,
} from '../serverHelpers.js'
import { AccessoryManager } from './AccessoryManager.js'

// Mock all heavy dependencies
vi.mock('@matter/main', () => {
  class MockEndpoint {
    deviceType: any
    options: any
    id: string | undefined
    close = vi.fn()
    add = vi.fn()
    construction = {
      ready: Promise.resolve(),
    }

    // Device types advertised through the descriptor, so tests can assert WHICH
    // type was added rather than only how many times act() ran.
    advertisedDeviceTypes: string[] = []
    act = vi.fn(async (fn: any) => fn({
      get: vi.fn(() => ({
        addDeviceTypes: vi.fn((name: string) => {
          this.advertisedDeviceTypes.push(name)
        }),
      })),
    }))

    constructor(deviceType: any, options: any) {
      this.deviceType = deviceType
      this.options = options
      this.id = options?.id
    }
  }
  return {
    Endpoint: MockEndpoint,
    VendorId: vi.fn((id: number) => id),
  }
})
vi.mock('@matter/main/behaviors', () => ({
  BasicInformationServer: { name: 'BasicInformationServer' },
  BridgedDeviceBasicInformationServer: {
    name: 'BridgedDeviceBasicInformationServer',
    enable: vi.fn(() => ({ name: 'BridgedDeviceBasicInformationServer.enable' })),
  },
  DescriptorServer: {
    name: 'DescriptorServer',
    with: vi.fn((...args: any[]) => ({ name: `DescriptorServer.with(${args.join(',')})` })),
  },
  FixedLabelServer: { name: 'FixedLabelServer' },
  PowerSourceServer: {
    name: 'PowerSourceServer',
    with: vi.fn((...args: any[]) => ({ name: `PowerSourceServer.with(${args.join(',')})` })),
  },
}))
vi.mock('../behaviors/EndpointContext.js', () => ({
  setDeclaredClusters: vi.fn(),
  setRegistryManager: vi.fn(),
}))
vi.mock('../behaviors/RvcCleanModeBehavior.js', () => ({
  HomebridgeRvcCleanModeServer: {
    name: 'HomebridgeRvcCleanModeServer',
    with: vi.fn((...args: any[]) => ({ name: `HomebridgeRvcCleanModeServer.with(${args.join(',')})` })),
  },
}))
vi.mock('../behaviors/ServiceAreaBehavior.js', () => ({
  HomebridgeServiceAreaServer: {
    name: 'HomebridgeServiceAreaServer',
    with: vi.fn((...args: any[]) => ({ name: `HomebridgeServiceAreaServer.with(${args.join(',')})` })),
  },
}))
// The two window covering notes are kept real: they are plain bookkeeping.
const windowCoveringComposed = vi.hoisted(() => new WeakSet<object>())
vi.mock('../serverHelpers.js', () => ({
  markWindowCoveringComposed: (accessory: object) => windowCoveringComposed.add(accessory),
  isWindowCoveringComposed: (accessory: object) => windowCoveringComposed.has(accessory),
  validateAccessoryRequiredFields: vi.fn(),
  detectWindowCoveringFeatures: vi.fn(() => []),
  applyWindowCoveringFeatures: vi.fn((dt: any) => dt),
  detectSmokeCoAlarmFeatures: vi.fn(() => ['SmokeAlarm']),
  applySmokeCoAlarmFeatures: vi.fn((dt: any) => dt),
  detectThermostatFeatures: vi.fn(() => ['Heating']),
  applyThermostatFeatures: vi.fn((dt: any) => dt),
  applyFanAutoFeature: vi.fn((dt: any) => dt),
  applyDeviceEnergyManagementFeatures: vi.fn((dt: any) => dt),
  applyEnergyEvseFeatures: vi.fn((dt: any) => dt),
  applyRoomAirConditionerAutoMode: vi.fn((dt: any) => dt),
  applyOptionalMeasurementClusters: vi.fn((dt: any) => dt),
  detectElectricalMeasurementClusters: vi.fn(() => ({ hasPowerMeasurement: false, energyFeatures: [] })),
  applyElectricalMeasurementDefaults: vi.fn(),
  applyLevelControlLightingFloor: vi.fn(),
  applyElectricalMeasurementClusters: vi.fn((dt: any) => dt),
  detectBehaviorFeatures: vi.fn(() => null),
  extractDeclaredFeatures: vi.fn(() => []),
  determineColorControlFeaturesFromHandlers: vi.fn(() => []),
  determineColorControlFeaturesFromClusters: vi.fn(() => []),
}))
vi.mock('../types.js', () => {
  class MatterDeviceError extends Error {
    constructor(message: string) {
      super(message)
      this.name = 'MatterDeviceError'
    }
  }
  return {
    MatterDeviceError,
    deviceTypes: {
      RoomAirConditioner: { deviceType: 0x0072, name: 'RoomAirConditioner' },
    },
    devices: {
      RoboticVacuumCleanerDevice: { deviceType: 0x0074 },
      SmokeCoAlarmDevice: { deviceType: 0x0076 },
      ThermostatDevice: { deviceType: 0x0301 },
      ElectricalSensorEndpoint: { deviceType: 0x0510 },
      RoboticVacuumCleanerRequirements: {
        RvcCleanModeServer: {
          name: 'RvcCleanModeServer',
          with: vi.fn((...args: any[]) => ({ name: `RvcCleanModeServer.with(${args.join(',')})` })),
        },
        ServiceAreaServer: {
          name: 'ServiceAreaServer',
          with: vi.fn((...args: any[]) => ({ name: `ServiceAreaServer.with(${args.join(',')})` })),
        },
      },
    },
  }
})
vi.mock('./BehaviorMap.js', () => ({
  CORE_CLUSTER_BEHAVIOR_MAP: {
    onOff: { name: 'HomebridgeOnOffServer' },
    levelControl: {
      name: 'HomebridgeLevelControlServer',
      with: vi.fn((...args: any[]) => ({ name: `HomebridgeLevelControlServer.with(${args.join(',')})` })),
    },
    colorControl: {
      name: 'HomebridgeColorControlServer',
      with: vi.fn((...args: any[]) => ({ name: `HomebridgeColorControlServer.with(${args.join(',')})` })),
    },
    thermostat: {
      name: 'HomebridgeThermostatServer',
      with: vi.fn((...args: any[]) => ({ name: `HomebridgeThermostatServer.with(${args.join(',')})` })),
    },
    windowCovering: {
      name: 'HomebridgeWindowCoveringServer',
      with: vi.fn((...args: any[]) => ({ name: `HomebridgeWindowCoveringServer.with(${args.join(',')})` })),
    },
    doorLock: { name: 'HomebridgeDoorLockServer' },
    fanControl: { name: 'HomebridgeFanControlServer' },
    identify: { name: 'HomebridgeIdentifyServer' },
    rvcOperationalState: { name: 'HomebridgeRvcOperationalStateServer' },
    rvcRunMode: { name: 'HomebridgeRvcRunModeServer' },
  },
}))
vi.mock('../../logger.js', () => {
  const mockLogger = {
    error: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    debug: vi.fn(),
    log: vi.fn(),
  }
  return {
    Logger: {
      withPrefix: vi.fn(() => mockLogger),
    },
  }
})
vi.mock('../../ipcService.js', () => ({
  IpcOutgoingEvent: { MATTER_EVENT: 'matterEvent' },
}))

function createMockDeps(overrides: Partial<AccessoryManagerDeps> = {}): AccessoryManagerDeps {
  const mockServerNode = {
    add: vi.fn(),
    act: vi.fn(async (fn: any) => fn({
      get: vi.fn(() => ({
        increaseConfigurationVersion: vi.fn(),
      })),
    })),
  }
  const mockAggregator = {
    add: vi.fn(),
    set: vi.fn(),
    state: {
      descriptor: { partsList: [] },
    },
  }

  return {
    config: {
      uniqueId: 'test-bridge',
      port: 5540,
      externalAccessory: false,
      debugModeEnabled: false,
    },
    accessories: new Map<string, InternalMatterAccessory>(),
    behaviorRegistry: {
      registerHandler: vi.fn(),
      registerHandlerSource: vi.fn(),
      registerPartEndpoint: vi.fn(),
      removeEndpoint: vi.fn((endpointId: string) => [endpointId]),
    } as any,
    registryManager: {
      registerEndpoint: vi.fn(),
      unregisterEndpoint: vi.fn(),
    } as any,
    accessoryCache: null,
    getServerNode: () => mockServerNode as any,
    getAggregator: () => mockAggregator as any,
    getIsRunning: () => true,
    getMonitoringEnabled: () => false,
    isCommissioned: () => false,
    ...overrides,
  }
}

// Composed (parts-bearing) accessories chain several `.with()` calls on the
// parent device type (BridgedDeviceBasicInformation, FixedLabel, PowerSource),
// so the mock must stay chainable at any depth.
function createChainableDeviceType(props: Record<string, unknown>): any {
  return {
    ...props,
    with: vi.fn(() => createChainableDeviceType(props)),
  }
}

// A parent device type whose `.with()` is a single self-returning spy, so a
// test can assert exactly which behaviors (FixedLabel, wired PowerSource) were
// composed onto it across the several chained `.with()` calls registerAccessory
// makes on the parent.
function createSpyDeviceType(props: Record<string, unknown>): any {
  const deviceType: any = { ...props }
  deviceType.with = vi.fn(() => deviceType)
  return deviceType
}

// A composed-device part: a plain device type plus a cluster, no handlers.
function createComposedPart(id = 'part-1'): any {
  return {
    id,
    displayName: `Part ${id}`,
    deviceType: createChainableDeviceType({ deviceType: 0x0100, name: 'OnOffLight' }),
    clusters: {
      onOff: { onOff: false },
    },
  }
}

function createMockAccessory(overrides: Partial<MatterAccessory> = {}): MatterAccessory {
  return {
    UUID: 'test-uuid-001',
    displayName: 'Test Light',
    deviceType: createChainableDeviceType({ deviceType: 0x0100, name: 'OnOffLight' }),
    serialNumber: 'SN-001',
    manufacturer: 'Test Mfg',
    model: 'Test Model',
    context: {},
    clusters: {
      onOff: { onOff: false },
    },
    ...overrides,
  }
}

describe('accessoryManager', () => {
  let manager: AccessoryManager

  beforeEach(() => {
    vi.clearAllMocks()
    manager = new AccessoryManager()
  })

  describe('registerAccessory', () => {
    it('should register an accessory successfully', async () => {
      const deps = createMockDeps()
      const accessory = createMockAccessory()

      await manager.registerAccessory('homebridge-test', 'TestPlatform', accessory, deps)

      expect(deps.accessories.size).toBe(1)
      expect(deps.accessories.has('test-uuid-001')).toBe(true)
    })

    it('advertises direct clean-mode changes only when the plugin opts in', async () => {
      const deps = createMockDeps()
      const accessory = createMockAccessory({
        displayName: 'Test Vacuum',
        deviceType: createChainableDeviceType({ deviceType: 0x0074, name: 'RoboticVacuumCleaner' }),
        clusters: {
          rvcCleanMode: {
            supportedModes: [
              {
                label: 'Vacuum',
                mode: 0,
                modeTags: [
                  { value: 0x4000 },
                ],
              },
            ],
            currentMode: 0,
          },
        },
        handlers: {
          rvcCleanMode: {
            changeToMode: vi.fn(),
          },
        },
        features: {
          rvcCleanMode: { directModeChange: true },
        },
      })

      await manager.registerAccessory('homebridge-test', 'TestPlatform', accessory, deps)

      expect((HomebridgeRvcCleanModeServer as any).with).toHaveBeenCalledWith('DirectModeChange')
      expect(Logger.withPrefix('Matter/Server').warn).not.toHaveBeenCalledWith(
        expect.stringContaining('rvcCleanMode.directModeChange is declared'),
      )
    })

    it('warns when direct clean-mode changes are declared without a change handler', async () => {
      const deps = createMockDeps()
      const accessory = createMockAccessory({
        displayName: 'Test Vacuum',
        deviceType: createChainableDeviceType({ deviceType: 0x0074, name: 'RoboticVacuumCleaner' }),
        clusters: {
          rvcCleanMode: {
            supportedModes: [
              {
                label: 'Vacuum',
                mode: 0,
                modeTags: [
                  { value: 0x4000 },
                ],
              },
            ],
            currentMode: 0,
          },
        },
        handlers: {
          rvcCleanMode: {},
        },
        features: {
          rvcCleanMode: { directModeChange: true },
        },
      })

      await manager.registerAccessory('homebridge-test', 'TestPlatform', accessory, deps)

      expect(Logger.withPrefix('Matter/Server').warn).toHaveBeenCalledWith(
        expect.stringContaining(
          'rvcCleanMode.directModeChange is declared but there is no changeToMode handler',
        ),
      )
      expect((HomebridgeRvcCleanModeServer as any).with).toHaveBeenCalledWith('DirectModeChange')
    })

    it('leaves direct clean-mode changes disabled unless the plugin opts in', async () => {
      const deps = createMockDeps()
      const accessory = createMockAccessory({
        displayName: 'Test Vacuum',
        deviceType: createChainableDeviceType({ deviceType: 0x0074, name: 'RoboticVacuumCleaner' }),
        clusters: {
          rvcCleanMode: {
            supportedModes: [
              {
                label: 'Vacuum',
                mode: 0,
                modeTags: [
                  { value: 0x4000 },
                ],
              },
            ],
            currentMode: 0,
          },
        },
        handlers: {
          rvcCleanMode: {
            changeToMode: vi.fn(),
          },
        },
        features: {
          rvcCleanMode: { directModeChange: false },
        },
      })

      await manager.registerAccessory('homebridge-test', 'TestPlatform', accessory, deps)

      expect((HomebridgeRvcCleanModeServer as any).with).not.toHaveBeenCalled()
    })

    it('does not treat a truthy non-boolean feature value as an opt-in', async () => {
      const deps = createMockDeps()
      const accessory = createMockAccessory({
        displayName: 'Test Vacuum',
        deviceType: createChainableDeviceType({ deviceType: 0x0074, name: 'RoboticVacuumCleaner' }),
        clusters: {
          rvcCleanMode: {
            supportedModes: [
              {
                label: 'Vacuum',
                mode: 0,
                modeTags: [
                  { value: 0x4000 },
                ],
              },
            ],
            currentMode: 0,
          },
        },
        handlers: {
          rvcCleanMode: {
            changeToMode: vi.fn(),
          },
        },
        features: {
          rvcCleanMode: { directModeChange: 'true' },
        } as any,
      })

      await manager.registerAccessory('homebridge-test', 'TestPlatform', accessory, deps)

      expect((HomebridgeRvcCleanModeServer as any).with).not.toHaveBeenCalled()
    })

    it('should bump the bridge configuration version when commissioned', async () => {
      const increaseConfigurationVersion = vi.fn()
      const deps = createMockDeps({
        isCommissioned: () => true,
      })
      const serverNode = deps.getServerNode() as any
      serverNode.act = vi.fn(async (fn: any) => fn({
        get: vi.fn(() => ({ increaseConfigurationVersion })),
      }))
      const accessory = createMockAccessory()

      await manager.registerAccessory('homebridge-test', 'TestPlatform', accessory, deps)

      expect(increaseConfigurationVersion).toHaveBeenCalledTimes(1)
    })

    it('should not bump the configuration version before commissioning', async () => {
      const deps = createMockDeps()
      const serverNode = deps.getServerNode() as any
      const accessory = createMockAccessory()

      await manager.registerAccessory('homebridge-test', 'TestPlatform', accessory, deps)

      expect(serverNode.act).not.toHaveBeenCalled()
    })

    it('does not fail the registration when the notification fails, and tries once (#3970)', async () => {
      const deps = createMockDeps({
        isCommissioned: () => true,
      })
      const serverNode = deps.getServerNode() as any
      serverNode.act = vi.fn().mockRejectedValue(new Error('some failure'))
      const accessory = createMockAccessory()

      // A dropped notification must never fail the accessory registration.
      // There is no retry: the write waits for its lock (see the real-node
      // test in server.cache.spec.ts).
      await expect(
        manager.registerAccessory('homebridge-test', 'TestPlatform', accessory, deps),
      ).resolves.toBeUndefined()

      expect(serverNode.act).toHaveBeenCalledTimes(1)
      expect(deps.accessories.has('test-uuid-001')).toBe(true)
    })

    it('should reject duplicate UUIDs', async () => {
      const deps = createMockDeps()
      const accessory = createMockAccessory()

      // Register first accessory
      await manager.registerAccessory('homebridge-test', 'TestPlatform', accessory, deps)

      // Attempt to register again with same UUID
      await expect(
        manager.registerAccessory('homebridge-test', 'TestPlatform', accessory, deps),
      ).rejects.toThrow('already registered')
    })

    // The bridge skips a refused accessory and carries on with the rest, so
    // the log is the only place a plugin developer can learn why.
    it('logs why a duplicate UUID is refused', async () => {
      const deps = createMockDeps()
      const accessory = createMockAccessory()
      await manager.registerAccessory('homebridge-test', 'TestPlatform', accessory, deps)

      await expect(
        manager.registerAccessory('homebridge-test', 'TestPlatform', accessory, deps),
      ).rejects.toThrow('already registered')

      const errors = vi.mocked(Logger.withPrefix('Matter/Server')).error.mock.calls
      expect(errors).toHaveLength(1)
      expect(String(errors[0][0])).toContain(accessory.displayName)
      expect(String(errors[0][1])).toContain('already registered')
    })

    it('logs a failed build once, not once per layer', async () => {
      const deps = createMockDeps()
      const accessory = createMockAccessory()
      deps.config.externalAccessory = false
      vi.spyOn(manager as any, 'prepareDeviceType').mockRejectedValueOnce(new Error('bad device type'))

      await expect(
        manager.registerAccessory('homebridge-test', 'TestPlatform', accessory, deps),
      ).rejects.toThrow('bad device type')

      expect(vi.mocked(Logger.withPrefix('Matter/Server')).error).toHaveBeenCalledTimes(1)
    })

    // Cache-restored accessories are rebuilt into the bridge before going online
    // (#3969). When the plugin later re-registers the same UUID it must attach to
    // the existing endpoint in place (no parts-list churn) rather than hitting the
    // duplicate-UUID error, and a genuine structural change must re-register fresh.
    describe('cache-restored attach-in-place (#3969)', () => {
      it('keeps live part handlers when the cached object itself is registered again', async () => {
        const deps = createMockDeps()
        const part = createComposedPart()
        const restored = {
          ...createMockAccessory({
            parts: [part],
          }),
          endpoint: { marker: 'restored-endpoint' },
          _parts: [part],
          registered: false,
          _restoredFromCache: true,
        } as any
        deps.accessories.set(restored.UUID, restored)
        const registry = new BehaviorRegistry(deps.accessories)
        deps.behaviorRegistry = registry
        await manager.registerAccessory('homebridge-test', 'TestPlatform', restored, deps)
        const handler = vi.fn()
        restored.parts[0].handlers = {
          onOff: { on: handler },
        }
        expect(registry.getHandler(`${restored.UUID}-part-${part.id}`, 'onOff', 'on')).toBe(handler)
        restored.parts[0].handlers = undefined
        expect(registry.getHandler(`${restored.UUID}-part-${part.id}`, 'onOff', 'on')).toBeUndefined()
      })

      it('rebuilds a retained part when its device type changes', async () => {
        const deps = createMockDeps()
        const part = createComposedPart()
        const restored = {
          ...createMockAccessory({
            parts: [part],
          }),
          endpoint: {
            marker: 'restored-endpoint',
            close: vi.fn(),
          },
          _parts: [part],
          registered: false,
          _restoredFromCache: true,
        } as any
        deps.accessories.set(restored.UUID, restored)
        const unregister = vi.spyOn(manager, 'unregisterAccessory')
        const replacement = {
          ...part,
          deviceType: createChainableDeviceType({ deviceType: 0x010A, name: 'OnOffPlugInUnit' }),
        }
        await manager.registerAccessory('homebridge-test', 'TestPlatform', createMockAccessory({
          parts: [replacement],
        }), deps)
        expect(unregister).toHaveBeenCalledWith(restored.UUID, deps, { keepStorage: true })
        expect(deps.accessories.get(restored.UUID)?.endpoint).not.toBe(restored.endpoint)
      })

      it('removes old parent and part handlers when a replacement omits them', async () => {
        const deps = createMockDeps()
        const oldHandler = vi.fn()
        const part = createComposedPart()
        const restored = {
          ...createMockAccessory({
            parts: [part],
          }),
          endpoint: { marker: 'restored-endpoint' },
          _parts: [part],
          registered: false,
          _restoredFromCache: true,
        } as any
        deps.accessories.set(restored.UUID, restored)
        const registry = new BehaviorRegistry(deps.accessories)
        deps.behaviorRegistry = registry
        const partId = `${restored.UUID}-part-${part.id}`
        registry.registerHandler(restored.UUID, 'onOff', 'on', oldHandler)
        registry.registerHandler(partId, 'onOff', 'on', oldHandler)
        registry.registerHandlerSource(partId, () => ({
          onOff: { on: oldHandler },
        }))
        registry.registerPartEndpoint(partId, restored.UUID, part.id)

        await manager.registerAccessory('homebridge-test', 'TestPlatform',
          createMockAccessory({
            parts: [part],
          }), deps)

        expect(registry.getHandler(restored.UUID, 'onOff', 'on')).toBeUndefined()
        expect(registry.getHandler(partId, 'onOff', 'on')).toBeUndefined()
        expect(oldHandler).not.toHaveBeenCalled()
      })

      it('attaches a plugin registration to a restored accessory in place when the shape is unchanged', async () => {
        const deps = createMockDeps()
        const restored = {
          ...createMockAccessory(),
          // a restore makes an empty handler stub per cached cluster
          handlers: { onOff: {} },
          endpoint: { marker: 'restored-endpoint' },
          registered: false,
          _restoredFromCache: true,
        } as any
        deps.accessories.set('test-uuid-001', restored)

        // Same UUID, same device type, now carrying the plugin's real handlers.
        const pluginAccessory = createMockAccessory({
          handlers: {
            onOff: {
              on: vi.fn(),
              off: vi.fn(),
            },
          },
        } as any)

        await manager.registerAccessory('homebridge-test', 'TestPlatform', pluginAccessory, deps)

        const stored = deps.accessories.get('test-uuid-001') as any
        expect(stored.registered).toBe(true)
        expect(stored._restoredFromCache).toBe(false)
        // Kept the endpoint built during restore — no new endpoint, no parts-list churn.
        expect(stored.endpoint).toEqual({ marker: 'restored-endpoint' })
        expect(deps.accessories.size).toBe(1)
        // The plugin's handlers were wired to the existing endpoint.
        expect(deps.behaviorRegistry.registerHandler).toHaveBeenCalledWith('test-uuid-001', 'onOff', 'on', expect.any(Function))
      })

      // The Homebridge behavior that calls a plugin's handlers is only on the
      // endpoint for clusters that had a handler set when it was built. A cache
      // written before the handler names were saved knows nothing of a cluster
      // with handlers and no state (keypadInput), so attaching in place would
      // wire the handlers to an endpoint that never calls them.
      it('re-registers when the plugin has handlers for a cluster the restored accessory had none for', async () => {
        const deps = createMockDeps()
        deps.accessories.set('test-uuid-001', {
          ...createMockAccessory(),
          handlers: { onOff: {} },
          endpoint: {
            marker: 'restored-endpoint',
            close: vi.fn(),
          },
          registered: false,
          _restoredFromCache: true,
        } as any)
        const unregisterSpy = vi.spyOn(manager, 'unregisterAccessory')

        await manager.registerAccessory('homebridge-test', 'TestPlatform', createMockAccessory({
          handlers: {
            onOff: {
              on: vi.fn(),
            },
            keypadInput: {
              sendKey: vi.fn(),
            },
          },
        } as any), deps)

        expect(unregisterSpy).toHaveBeenCalledWith('test-uuid-001', deps, { keepStorage: true })
        expect((deps.accessories.get('test-uuid-001') as any).endpoint).not.toEqual(expect.objectContaining({ marker: 'restored-endpoint' }))
      })

      // A plugin update can declare a cluster that has state and no handlers, a
      // battery on a sensor being the usual one. The endpoint built from the
      // cache does not have it, so attaching in place left it out until the
      // restart after.
      describe('a cluster the plugin declares for the first time', () => {
        const powerSource = {
          status: 1,
          order: 0,
          description: 'Battery',
          batPercentRemaining: 200,
        }
        const endpointWith = (...clusterNames: string[]) => ({
          marker: 'restored-endpoint',
          close: vi.fn(),
          behaviors: {
            supported: Object.fromEntries(clusterNames.map(name => [name, {}])),
          },
        })

        it('re-registers when the restored accessory lacks it, and keeps its storage', async () => {
          const deps = createMockDeps()
          const restored = {
            ...createMockAccessory(),
            endpoint: endpointWith('onOff'),
            registered: false,
            _restoredFromCache: true,
          } as any
          deps.accessories.set('test-uuid-001', restored)
          const unregisterSpy = vi.spyOn(manager, 'unregisterAccessory')

          const accessory = createMockAccessory()
          accessory.clusters = { ...accessory.clusters, powerSource }
          await manager.registerAccessory('homebridge-test', 'TestPlatform', accessory, deps)

          expect(unregisterSpy).toHaveBeenCalledWith('test-uuid-001', deps, { keepStorage: true })
          expect((deps.accessories.get('test-uuid-001') as any).endpoint).not.toBe(restored.endpoint)
        })

        it('re-registers when a restored part lacks it', async () => {
          const deps = createMockDeps()
          const part = createComposedPart()
          const restored = {
            ...createMockAccessory({
              parts: [part],
            }),
            endpoint: endpointWith('onOff'),
            _parts: [
              {
                ...part,
                endpoint: endpointWith('onOff'),
              },
            ],
            registered: false,
            _restoredFromCache: true,
          } as any
          deps.accessories.set('test-uuid-001', restored)
          const unregisterSpy = vi.spyOn(manager, 'unregisterAccessory')

          await manager.registerAccessory('homebridge-test', 'TestPlatform', createMockAccessory({
            parts: [
              {
                ...part,
                clusters: { ...part.clusters, powerSource },
              },
            ],
          } as any), deps)

          expect(unregisterSpy).toHaveBeenCalledWith('test-uuid-001', deps, { keepStorage: true })
        })

        it('attaches in place when the cache already has it, even if the device type does not support it', async () => {
          const deps = createMockDeps()
          const withUnsupported = () => {
            const accessory = createMockAccessory()
            accessory.clusters = {
              ...accessory.clusters,
              notACluster: { value: 1 },
            }
            return accessory
          }
          const restored = {
            ...withUnsupported(),
            endpoint: endpointWith('onOff'),
            registered: false,
            _restoredFromCache: true,
          } as any
          deps.accessories.set('test-uuid-001', restored)
          const unregisterSpy = vi.spyOn(manager, 'unregisterAccessory')

          await manager.registerAccessory('homebridge-test', 'TestPlatform', withUnsupported(), deps)

          expect(unregisterSpy).not.toHaveBeenCalled()
          expect((deps.accessories.get('test-uuid-001') as any).endpoint).toBe(restored.endpoint)
        })
      })

      it('treats an omitted feature and an explicit false value as the same shape', async () => {
        const deps = createMockDeps()
        const restored = {
          ...createMockAccessory({
            features: {
              rvcCleanMode: { directModeChange: false },
            },
          }),
          endpoint: { marker: 'restored-endpoint' },
          registered: false,
          _restoredFromCache: true,
        } as any
        deps.accessories.set('test-uuid-001', restored)
        const unregisterSpy = vi.spyOn(manager, 'unregisterAccessory')

        await manager.registerAccessory('homebridge-test', 'TestPlatform', createMockAccessory(), deps)

        expect(unregisterSpy).not.toHaveBeenCalled()
        expect((deps.accessories.get('test-uuid-001') as any).endpoint).toBe(restored.endpoint)
      })

      // ⚠️ The cache stores a device type as {name, code} only, so composed
      // features do not survive it - a restore rebuilds the BASE type. A plugin
      // that used api.matter.deviceRequirements to compose the cluster itself
      // (say a thermostat that heats and cools but has no auto mode) hands back
      // a type whose name is identical, so a name-only shape check attached in
      // place and kept the restored endpoint - silently reverting to detected
      // features on every restart. Compare what is composed, not just the name.
      it('re-registers when the plugin composed a cluster the restored type lacks', async () => {
        const deps = createMockDeps()
        deps.accessories.set('test-uuid-001', {
          ...createMockAccessory({
            // what a restore rebuilds: deviceTypes.Thermostat, no thermostat behavior
            deviceType: createChainableDeviceType({ deviceType: 0x0301, name: 'Thermostat' }),
          }),
          endpoint: {
            marker: 'restored-endpoint',
            close: vi.fn(),
          },
          registered: false,
          _restoredFromCache: true,
        } as any)

        const pluginAccessory = createMockAccessory({
          deviceType: createChainableDeviceType({
            deviceType: 0x0301,
            name: 'Thermostat',
            behaviors: { thermostat: {} },
          }),
        })

        await manager.registerAccessory('homebridge-test', 'TestPlatform', pluginAccessory, deps)

        const stored = deps.accessories.get('test-uuid-001') as any
        expect(stored.endpoint).not.toEqual({
          marker: 'restored-endpoint',
          close: expect.anything(),
        })
        expect(stored.registered).toBe(true)
      })

      // The restore now puts the cached cluster features back, so the shape
      // check compares them too - otherwise a plugin that changed its mind (a
      // fan that gained Auto) would keep the restored endpoint with the old ones.
      it('re-registers when the plugin now composes a cluster with different features', async () => {
        const deps = createMockDeps()
        deps.accessories.set('test-uuid-001', {
          ...createMockAccessory({
            deviceType: createChainableDeviceType({
              deviceType: 0x002B,
              name: 'Fan',
              behaviors: {
                fanControl: {
                  features: { auto: false },
                },
              },
            }),
          }),
          endpoint: {
            marker: 'restored-endpoint',
            close: vi.fn(),
          },
          registered: false,
          _restoredFromCache: true,
        } as any)

        const pluginAccessory = createMockAccessory({
          deviceType: createChainableDeviceType({
            deviceType: 0x002B,
            name: 'Fan',
            behaviors: {
              fanControl: {
                features: { auto: true },
              },
            },
          }),
        })

        await manager.registerAccessory('homebridge-test', 'TestPlatform', pluginAccessory, deps)

        const stored = deps.accessories.get('test-uuid-001') as any
        expect(stored.endpoint).not.toEqual({
          marker: 'restored-endpoint',
          close: expect.anything(),
        })
        expect(stored.registered).toBe(true)
      })

      it('attaches in place when the restored features match the plugin\'s', async () => {
        const deps = createMockDeps()
        const fan = () => createChainableDeviceType({
          deviceType: 0x002B,
          name: 'Fan',
          behaviors: {
            fanControl: {
              features: { auto: true },
            },
          },
        })
        deps.accessories.set('test-uuid-001', {
          ...createMockAccessory({
            deviceType: fan(),
          }),
          endpoint: { marker: 'restored-endpoint' },
          registered: false,
          _restoredFromCache: true,
        } as any)

        await manager.registerAccessory('homebridge-test', 'TestPlatform', createMockAccessory({
          deviceType: fan(),
        }), deps)

        expect((deps.accessories.get('test-uuid-001') as any).endpoint).toEqual({ marker: 'restored-endpoint' })
      })

      it('re-registers when an explicit endpoint feature changes after cache restore', async () => {
        const deps = createMockDeps()
        const restored = {
          ...createMockAccessory(),
          endpoint: {
            marker: 'restored-endpoint',
            close: vi.fn(),
          },
          registered: false,
          _restoredFromCache: true,
        } as any
        deps.accessories.set('test-uuid-001', restored)
        const unregisterSpy = vi.spyOn(manager, 'unregisterAccessory')

        const pluginAccessory = createMockAccessory({
          features: {
            rvcCleanMode: { directModeChange: true },
          },
        })

        await manager.registerAccessory('homebridge-test', 'TestPlatform', pluginAccessory, deps)

        expect(unregisterSpy).toHaveBeenCalledWith('test-uuid-001', deps, { keepStorage: true })
        expect((deps.accessories.get('test-uuid-001') as any).endpoint).not.toBe(restored.endpoint)
      })

      it('re-registers when a composed part feature changes after cache restore', async () => {
        const deps = createMockDeps()
        const part = (directModeChange?: boolean) => ({
          id: 'vacuum-part',
          displayName: 'Vacuum Part',
          deviceType: createChainableDeviceType({ deviceType: 0x0074, name: 'RoboticVacuumCleaner' }),
          features: directModeChange === undefined
            ? undefined
            : {
                rvcCleanMode: { directModeChange },
              },
          clusters: {
            rvcCleanMode: {
              supportedModes: [
                {
                  label: 'Vacuum',
                  mode: 0,
                  modeTags: [
                    { value: 0x4000 },
                  ],
                },
              ],
              currentMode: 0,
            },
          },
          handlers: {
            rvcCleanMode: {
              changeToMode: vi.fn(),
            },
          },
        })
        const restoredPart = part()
        const restored = {
          ...createMockAccessory({
            parts: [restoredPart],
          }),
          endpoint: {
            marker: 'restored-endpoint',
            close: vi.fn(),
          },
          _parts: [restoredPart],
          registered: false,
          _restoredFromCache: true,
        } as any
        deps.accessories.set('test-uuid-001', restored)
        const unregisterSpy = vi.spyOn(manager, 'unregisterAccessory')

        const pluginAccessory = createMockAccessory({
          parts: [
            part(true),
          ],
        } as any)

        await manager.registerAccessory('homebridge-test', 'TestPlatform', pluginAccessory, deps)

        expect(unregisterSpy).toHaveBeenCalledWith('test-uuid-001', deps, { keepStorage: true })
        expect((deps.accessories.get('test-uuid-001') as any).endpoint).not.toBe(restored.endpoint)
      })

      it('does not throw the duplicate-UUID error for a restored accessory', async () => {
        const deps = createMockDeps()
        deps.accessories.set('test-uuid-001', {
          ...createMockAccessory(),
          endpoint: {
            close: vi.fn(),
          },
          registered: false,
          _restoredFromCache: true,
        } as any)

        await expect(
          manager.registerAccessory('homebridge-test', 'TestPlatform', createMockAccessory(), deps),
        ).resolves.toBeUndefined()
      })

      it('re-registers fresh when a restored accessory changed device type', async () => {
        const deps = createMockDeps()
        const restored = {
          ...createMockAccessory(),
          deviceType: {
            deviceType: 0x000A,
            name: 'DoorLock',
            with: vi.fn(() => ({
              deviceType: 0x000A,
              with: vi.fn(),
            })),
          },
          endpoint: {
            close: vi.fn(),
          },
          registered: false,
          _restoredFromCache: true,
        } as any
        deps.accessories.set('test-uuid-001', restored)
        const unregisterSpy = vi.spyOn(manager, 'unregisterAccessory')

        // Plugin registers the same UUID but as a different device type.
        await manager.registerAccessory('homebridge-test', 'TestPlatform', createMockAccessory(), deps)

        expect(unregisterSpy).toHaveBeenCalledWith('test-uuid-001', deps, { keepStorage: true })
        const stored = deps.accessories.get('test-uuid-001') as any
        expect(stored).toBeDefined()
        expect((stored.deviceType as any).name).toBe('OnOffLight')
        expect(stored._restoredFromCache).toBeFalsy()
      })

      // The cached entry is what the next start restores from. It is held
      // until the new structure is registered, so a failed attempt keeps it.
      it('holds the cached entry over a re-registration, and lets go once that worked', async () => {
        const mockCache = {
          retain: vi.fn(),
          release: vi.fn(),
          hasCached: vi.fn(() => false),
          getCached: vi.fn(),
          removeCached: vi.fn(),
          requestSave: vi.fn(),
        }
        const deps = createMockDeps({ accessoryCache: mockCache as any })
        const restoredDoorLock = () => ({
          ...createMockAccessory(),
          deviceType: { deviceType: 0x000A, name: 'DoorLock' },
          endpoint: {
            close: vi.fn(),
          },
          registered: false,
          _restoredFromCache: true,
        }) as any

        deps.accessories.set('test-uuid-001', restoredDoorLock())
        await manager.registerAccessory('homebridge-test', 'TestPlatform', createMockAccessory(), deps)

        expect(mockCache.retain).toHaveBeenCalledWith('test-uuid-001')
        expect(mockCache.retain.mock.invocationCallOrder[0]).toBeLessThan(mockCache.removeCached.mock.invocationCallOrder[0])
        expect(mockCache.release).toHaveBeenCalledWith('test-uuid-001')

        // the same again, but this time the new registration fails
        mockCache.retain.mockClear()
        mockCache.release.mockClear()
        deps.accessories.set('test-uuid-001', restoredDoorLock())
        vi.spyOn(manager as any, 'prepareDeviceType').mockRejectedValueOnce(new Error('conformance'))

        await expect(manager.registerAccessory('homebridge-test', 'TestPlatform', createMockAccessory(), deps)).rejects.toThrow('conformance')

        expect(mockCache.retain).toHaveBeenCalledWith('test-uuid-001')
        expect(mockCache.release).not.toHaveBeenCalled()
      })

      // A composed device type never matches the base type the cache restores,
      // so it takes the re-register path on every start. The new endpoint must
      // keep the old uniqueId, or controllers may see a new device (#4018).
      it('keeps the uniqueId of the replaced endpoint when re-registering', async () => {
        const deps = createMockDeps()
        deps.accessories.set('test-uuid-001', {
          ...createMockAccessory({
            deviceType: createChainableDeviceType({ deviceType: 0x0302, name: 'TemperatureSensor' }),
          }),
          endpoint: {
            state: {
              bridgedDeviceBasicInformation: { uniqueId: 'restored-unique-id' },
            },
            close: vi.fn(),
          },
          registered: false,
          _restoredFromCache: true,
        } as any)

        const pluginAccessory = createMockAccessory({
          deviceType: createChainableDeviceType({
            deviceType: 0x0302,
            name: 'TemperatureSensor',
            behaviors: { relativeHumidityMeasurement: {} },
          }),
        })

        await manager.registerAccessory('homebridge-test', 'TestPlatform', pluginAccessory, deps)

        const stored = deps.accessories.get('test-uuid-001') as any
        expect(stored.endpoint.options.bridgedDeviceBasicInformation.uniqueId).toBe('restored-unique-id')
      })

      it('lets matter.js generate a uniqueId when the replaced endpoint state cannot be read', async () => {
        const deps = createMockDeps()
        const endpoint = {
          close: vi.fn(),
        }
        Object.defineProperty(endpoint, 'state', {
          get() {
            throw new Error('behaviors not initialized')
          },
        })
        deps.accessories.set('test-uuid-001', {
          ...createMockAccessory({
            deviceType: createChainableDeviceType({ deviceType: 0x0302, name: 'TemperatureSensor' }),
          }),
          endpoint,
          registered: false,
          _restoredFromCache: true,
        } as any)

        const pluginAccessory = createMockAccessory({
          deviceType: createChainableDeviceType({
            deviceType: 0x0302,
            name: 'TemperatureSensor',
            behaviors: { relativeHumidityMeasurement: {} },
          }),
        })

        await manager.registerAccessory('homebridge-test', 'TestPlatform', pluginAccessory, deps)

        const stored = deps.accessories.get('test-uuid-001') as any
        expect(stored.registered).toBe(true)
        expect(stored.endpoint.options.bridgedDeviceBasicInformation).not.toHaveProperty('uniqueId')
      })
    })

    it('does not set a uniqueId for a fresh registration', async () => {
      const deps = createMockDeps()

      await manager.registerAccessory('homebridge-test', 'TestPlatform', createMockAccessory(), deps)

      const stored = deps.accessories.get('test-uuid-001') as any
      expect(stored.endpoint.options.bridgedDeviceBasicInformation).not.toHaveProperty('uniqueId')
    })

    it('should throw when server is not started', async () => {
      const deps = createMockDeps({
        getServerNode: () => null,
      })
      const accessory = createMockAccessory()

      await expect(
        manager.registerAccessory('homebridge-test', 'TestPlatform', accessory, deps),
      ).rejects.toThrow('not started')
    })

    it('should throw when device limit is reached', async () => {
      const accessories = new Map<string, InternalMatterAccessory>()
      // Fill up to max capacity
      for (let i = 0; i < 1000; i++) {
        accessories.set(`uuid-${i}`, { UUID: `uuid-${i}` } as any)
      }

      const deps = createMockDeps({ accessories })
      const accessory = createMockAccessory({ UUID: 'uuid-overflow' })

      await expect(
        manager.registerAccessory('homebridge-test', 'TestPlatform', accessory, deps),
      ).rejects.toThrow('Maximum device limit')
    })

    it('keeps restored handler lookup connected to the object returned to the plugin', async () => {
      const deps = createMockDeps()
      const accessory = createMockAccessory() as InternalMatterAccessory
      accessory._restoredFromCache = true
      accessory.handlers = { serviceArea: {} }
      await manager.registerAccessory('homebridge-test', 'TestPlatform', accessory, deps)
      const source = vi.mocked(deps.behaviorRegistry.registerHandlerSource).mock.calls.find(call => call[0] === accessory.UUID)?.[1]
      expect(source).toBeTypeOf('function')
      const selectAreas = vi.fn()
      accessory.handlers = {
        serviceArea: { selectAreas },
      }
      expect(source?.()?.serviceArea?.selectAreas).toBe(selectAreas)
    })

    it('should register handlers when provided', async () => {
      const deps = createMockDeps()
      const accessory = createMockAccessory({
        handlers: {
          onOff: {
            on: vi.fn(),
            off: vi.fn(),
          },
        },
      })

      await manager.registerAccessory('homebridge-test', 'TestPlatform', accessory, deps)

      expect(deps.registryManager.registerEndpoint).toHaveBeenCalledWith('test-uuid-001', deps.behaviorRegistry)
      expect(deps.behaviorRegistry.registerHandler).toHaveBeenCalledWith('test-uuid-001', 'onOff', 'on', expect.any(Function))
      expect(deps.behaviorRegistry.registerHandler).toHaveBeenCalledWith('test-uuid-001', 'onOff', 'off', expect.any(Function))
    })

    it('should save to cache after registration', async () => {
      const mockCache = {
        retain: vi.fn(),
        release: vi.fn(),
        requestSave: vi.fn(),
        hasCached: vi.fn(() => false),
        getCached: vi.fn(),
      }
      const deps = createMockDeps({ accessoryCache: mockCache as any })
      const accessory = createMockAccessory()

      await manager.registerAccessory('homebridge-test', 'TestPlatform', accessory, deps)

      expect(mockCache.requestSave).toHaveBeenCalled()
    })

    it('should restore cached state before registration', async () => {
      const cachedData = {
        clusters: {
          onOff: { onOff: true }, // cached as "on"
        },
        context: { savedKey: 'savedValue' },
      }
      const mockCache = {
        retain: vi.fn(),
        release: vi.fn(),
        hasCached: vi.fn(() => true),
        getCached: vi.fn(() => cachedData),
        requestSave: vi.fn(),
      }
      const deps = createMockDeps({ accessoryCache: mockCache as any })
      const accessory = createMockAccessory({
        clusters: {
          onOff: { onOff: false },
        }, // plugin says "off"
      })

      await manager.registerAccessory('homebridge-test', 'TestPlatform', accessory, deps)

      // Cached state should have been merged (cache overrides plugin defaults)
      expect(accessory.clusters!.onOff!.onOff).toBe(true)
      expect(accessory.context).toEqual({ savedKey: 'savedValue' })
    })
  })

  /**
   * ⚠️ Handlers are functions, so they are not cached. The cache restore synthesizes
   * empty stubs in their place, which meant ColorControl came back with no features
   * at all — and a persisted colorTemperatureMireds or currentHue then failed Matter's
   * conformance check ("Matter does not allow you to set this attribute"), taking the
   * whole accessory registration down on every single restart.
   */
  describe('colorControl features on a cache restore', () => {
    it('falls back to the cluster attributes when the handlers are empty stubs', async () => {
      vi.mocked(detectBehaviorFeatures).mockReturnValueOnce(['ColorTemperature'])
      vi.mocked(determineColorControlFeaturesFromHandlers).mockReturnValueOnce([])
      vi.mocked(determineColorControlFeaturesFromClusters).mockReturnValueOnce(['ColorTemperature'])

      const deps = createMockDeps()
      const accessory = createMockAccessory({
        // exactly what the restore builds: a stub per cached cluster, no logic names
        handlers: { colorControl: {} },
        clusters: {
          onOff: { onOff: false },
          colorControl: { colorTemperatureMireds: 370 },
        },
      })

      await manager.registerAccessory('homebridge-test', 'TestPlatform', accessory, deps)

      expect(determineColorControlFeaturesFromClusters).toHaveBeenCalledWith(accessory.clusters)
    })

    it('prefers the handlers when the plugin has supplied real ones', async () => {
      vi.mocked(detectBehaviorFeatures).mockReturnValueOnce(['ColorTemperature'])
      vi.mocked(determineColorControlFeaturesFromHandlers).mockReturnValueOnce(['ColorTemperature'])

      const deps = createMockDeps()
      const accessory = createMockAccessory({
        handlers: {
          colorControl: {
            moveToColorTemperatureLogic: vi.fn(),
          },
        },
        clusters: {
          onOff: { onOff: false },
          colorControl: { colorTemperatureMireds: 370 },
        },
      })

      await manager.registerAccessory('homebridge-test', 'TestPlatform', accessory, deps)

      // the handlers are the authority on what the plugin can actually do
      expect(determineColorControlFeaturesFromClusters).not.toHaveBeenCalled()
    })
  })

  describe('windowCovering composed by the plugin', () => {
    const wcClusters = {
      windowCovering: {
        currentPositionLiftPercent100ths: 0,
        targetPositionLiftPercent100ths: 0,
      },
    }

    it('still detects features for a plugin that did not compose the cluster', async () => {
      vi.mocked(detectWindowCoveringFeatures).mockReturnValueOnce(['Lift'])

      const deps = createMockDeps()
      const accessory = createMockAccessory({
        deviceType: createChainableDeviceType({ deviceType: 0x0202, name: 'WindowCovering' }),
        clusters: wcClusters,
      })

      await manager.registerAccessory('homebridge-test', 'TestPlatform', accessory, deps)

      expect(applyWindowCoveringFeatures).toHaveBeenCalled()
    })

    it('leaves the plugin\'s own composition alone', async () => {
      vi.mocked(detectWindowCoveringFeatures).mockReturnValueOnce(['Lift'])

      const deps = createMockDeps()
      const accessory = createMockAccessory({
        // what a plugin gets from deviceTypes.WindowCovering.with(
        //   deviceRequirements.WindowCovering.WindowCoveringServer.with('Lift'))
        deviceType: createChainableDeviceType({
          deviceType: 0x0202,
          name: 'WindowCovering',
          behaviors: { windowCovering: {} },
        }),
        clusters: wcClusters,
      })

      await manager.registerAccessory('homebridge-test', 'TestPlatform', accessory, deps)

      expect(applyWindowCoveringFeatures).not.toHaveBeenCalled()
    })

    // ⚠️ The trap: applyWindowCoveringFeatures is also what sets this flag, and
    // the flag is what stops the behavior loop layering the custom
    // WindowCovering server (with NO features) over the plugin's composition.
    // Skipping the call without setting the flag moves the bug rather than
    // fixing it, so pin the flag, not just the skipped call.
    it('still marks the custom behavior as handled, so nothing is layered on top', async () => {
      vi.mocked(detectWindowCoveringFeatures).mockReturnValueOnce(['Lift'])

      const deps = createMockDeps()
      const accessory = createMockAccessory({
        deviceType: createChainableDeviceType({
          deviceType: 0x0202,
          name: 'WindowCovering',
          behaviors: { windowCovering: {} },
        }),
        clusters: wcClusters,
        handlers: {
          windowCovering: {
            upOrOpen: vi.fn(),
          },
        },
      })

      await manager.registerAccessory('homebridge-test', 'TestPlatform', accessory, deps)

      expect(isWindowCoveringComposed(accessory)).toBe(true)
      expect(accessory.context).not.toHaveProperty('_skipWindowCoveringBehavior')
    })
  })

  describe('warning about a cluster with no custom behavior', () => {
    function warnings() {
      return vi.mocked(Logger.withPrefix('Matter/Server')).warn.mock.calls.map((call: any[]) => String(call[0]))
    }

    // The cache restore synthesizes an empty handler stub per cached cluster, because
    // functions cannot be cached. Warning on those meant complaining about clusters the
    // plugin never intended to handle - nine lines on a restart for a plugin that had
    // done nothing wrong.
    it('stays quiet for a cluster whose handlers are an empty stub', async () => {
      const deps = createMockDeps()
      const accessory = createMockAccessory({
        handlers: { smokeCoAlarm: {}, temperatureMeasurement: {} },
        clusters: {
          smokeCoAlarm: { smokeState: 0 },
          temperatureMeasurement: { measuredValue: 2000 },
        },
      })

      await manager.registerAccessory('homebridge-test', 'TestPlatform', accessory, deps)

      expect(warnings().filter(message => message.includes('No custom behavior class'))).toEqual([])
    })

    // Still worth saying when it is real: a handler that can never be routed is a gap.
    it('warns when the plugin really did supply a handler we cannot route', async () => {
      const deps = createMockDeps()
      const accessory = createMockAccessory({
        handlers: {
          smokeCoAlarm: {
            selfTestRequestLogic: vi.fn(),
          },
        },
        clusters: {
          smokeCoAlarm: { smokeState: 0 },
        },
      })

      await manager.registerAccessory('homebridge-test', 'TestPlatform', accessory, deps)

      expect(warnings().some(message => message.includes('smokeCoAlarm'))).toBe(true)
    })
  })

  describe('electrical measurement registration', () => {
    it('applies defaults, behaviors and the descriptor device type when electrical clusters are detected', async () => {
      vi.mocked(detectElectricalMeasurementClusters).mockReturnValueOnce({
        hasPowerMeasurement: true,
        energyFeatures: ['ImportedEnergy', 'CumulativeEnergy'],
      })
      const deps = createMockDeps()
      const accessory = createMockAccessory({
        clusters: {
          onOff: { onOff: false },
          electricalPowerMeasurement: { activePower: 0 },
        },
      })

      await manager.registerAccessory('homebridge-test', 'TestPlatform', accessory, deps)

      expect(applyElectricalMeasurementDefaults).toHaveBeenCalledWith(
        accessory,
        expect.objectContaining({ hasPowerMeasurement: true }),
      )
      expect(applyElectricalMeasurementClusters).toHaveBeenCalled()
      // The ElectricalSensor device type is advertised through the descriptor
      // after the endpoint joins the node.
      const internal = deps.accessories.get('test-uuid-001') as any
      expect(internal.endpoint.act).toHaveBeenCalledTimes(1)
    })

    /**
     * ⚠️ A battery is invisible to a controller unless the endpoint advertises
     * the PowerSource device type as well as carrying the cluster. Apple Home
     * showed no battery at all while every attribute was present and correct
     * (homebridge-sharkiq#88).
     */
    it('advertises the PowerSource device type for a declared battery', async () => {
      const deps = createMockDeps()
      const accessory = createMockAccessory({
        clusters: {
          onOff: { onOff: false },
          powerSource: { batPercentRemaining: 180, batChargeLevel: 0, batChargeState: 1 },
        },
      })

      await manager.registerAccessory('homebridge-test', 'TestPlatform', accessory, deps)

      const internal = deps.accessories.get('test-uuid-001') as any
      expect(internal.endpoint.advertisedDeviceTypes).toContain('PowerSource')
    })

    it('advertises PowerSource for a non-battery power source too', async () => {
      const deps = createMockDeps()
      const accessory = createMockAccessory({
        clusters: {
          onOff: { onOff: false },
          powerSource: { status: 1, order: 0, description: 'AC Power' },
        },
      })

      await manager.registerAccessory('homebridge-test', 'TestPlatform', accessory, deps)

      const internal = deps.accessories.get('test-uuid-001') as any
      expect(internal.endpoint.advertisedDeviceTypes).toContain('PowerSource')
    })

    it('does not advertise PowerSource when the accessory declares none', async () => {
      const deps = createMockDeps()
      const accessory = createMockAccessory()

      await manager.registerAccessory('homebridge-test', 'TestPlatform', accessory, deps)

      const internal = deps.accessories.get('test-uuid-001') as any
      expect(internal.endpoint.advertisedDeviceTypes).not.toContain('PowerSource')
    })

    it('runs electrical detection for composed-device parts too', async () => {
      // First call = main accessory (nothing), second call = the part (power)
      vi.mocked(detectElectricalMeasurementClusters)
        .mockReturnValueOnce({ hasPowerMeasurement: false, energyFeatures: [] })
        .mockReturnValueOnce({ hasPowerMeasurement: true, energyFeatures: [] })
      const deps = createMockDeps()
      const accessory = createMockAccessory({
        parts: [
          {
            id: 'outlet-1',
            displayName: 'Metered Outlet 1',
            deviceType: {
              deviceType: 0x010A,
              with: vi.fn(() => ({
                deviceType: 0x010A,
                with: vi.fn(),
              })),
            } as any,
            clusters: {
              onOff: { onOff: false },
              electricalPowerMeasurement: { activePower: 0 },
            },
          },
        ],
      })

      await manager.registerAccessory('homebridge-test', 'TestPlatform', accessory, deps)

      expect(applyElectricalMeasurementDefaults).toHaveBeenCalledTimes(1)
      // The part runs through the parent's preparation pipeline as an
      // accessory-shaped view of itself. `clusters` must be the part's own
      // object, not a copy, or the defaults written here would be applied to
      // something that is then thrown away.
      const [target, detection] = vi.mocked(applyElectricalMeasurementDefaults).mock.calls[0]
      expect(target.displayName).toBe('Metered Outlet 1')
      expect(target.clusters).toBe(accessory.parts![0].clusters)
      expect(detection).toEqual(expect.objectContaining({ hasPowerMeasurement: true }))
      const internal = deps.accessories.get('test-uuid-001') as any
      expect(internal.endpoint.act).not.toHaveBeenCalled() // main endpoint unaffected
      expect(internal._parts[0].endpoint.act).toHaveBeenCalledTimes(1) // part advertises 0x0510
    })

    it('skips electrical wiring when no electrical clusters are declared', async () => {
      const deps = createMockDeps()
      const accessory = createMockAccessory()

      await manager.registerAccessory('homebridge-test', 'TestPlatform', accessory, deps)

      expect(applyElectricalMeasurementDefaults).not.toHaveBeenCalled()
      expect(applyElectricalMeasurementClusters).not.toHaveBeenCalled()
      const internal = deps.accessories.get('test-uuid-001') as any
      expect(internal.endpoint.act).not.toHaveBeenCalled()
    })
  })

  describe('powerSource (battery) composition', () => {
    // A battery cluster must compose for any device type, not just
    // RoboticVacuumCleaner, and — since it is read-only — even for accessories
    // that declare no handlers at all (sensors).

    it('composes PowerSource for a non-RVC device type that has handlers (e.g. a lock)', async () => {
      const deps = createMockDeps()
      const accessory = createMockAccessory({
        deviceType: {
          deviceType: 0x000A,
          name: 'DoorLock',
          with: vi.fn(() => ({
            deviceType: 0x000A,
            with: vi.fn(),
          })),
        } as any,
        clusters: {
          doorLock: { lockState: 1 },
          powerSource: { batPercentRemaining: 200, batChargeLevel: 0 },
        },
        handlers: {
          doorLock: {
            lockDoor: vi.fn(),
            unlockDoor: vi.fn(),
          },
        },
      })

      await manager.registerAccessory('homebridge-test', 'TestPlatform', accessory, deps)

      // Every battery composes Rechargeable, with batChargeState seeded, so a
      // device that starts reporting a charge state later is not rejected by
      // conformance (#3982)
      expect(PowerSourceServer.with).toHaveBeenCalledWith('Battery', 'Rechargeable')
    })

    it('composes PowerSource for a non-RVC device with no handlers (e.g. a battery-powered sensor)', async () => {
      const deps = createMockDeps()
      const accessory = createMockAccessory({
        deviceType: {
          deviceType: 0x0015,
          name: 'ContactSensor',
          with: vi.fn(() => ({
            deviceType: 0x0015,
            with: vi.fn(),
          })),
        } as any,
        clusters: {
          // read-only sensor: a battery, and no handlers at all
          powerSource: { batPercentRemaining: 200, batChargeLevel: 0 },
        },
      })
      delete (accessory as any).handlers

      await manager.registerAccessory('homebridge-test', 'TestPlatform', accessory, deps)

      // Regression guard for the no-handlers early return: without the fix this
      // accessory bails before the battery is ever composed.
      expect(PowerSourceServer.with).toHaveBeenCalledWith('Battery', 'Rechargeable')
    })

    it('composes the Rechargeable feature when a charge state is declared', async () => {
      const deps = createMockDeps()
      const accessory = createMockAccessory({
        deviceType: {
          deviceType: 0x000A,
          name: 'DoorLock',
          with: vi.fn(() => ({
            deviceType: 0x000A,
            with: vi.fn(),
          })),
        } as any,
        clusters: {
          doorLock: { lockState: 1 },
          powerSource: { batPercentRemaining: 200, batChargeLevel: 0, batChargeState: 0 },
        },
        handlers: {
          doorLock: {
            lockDoor: vi.fn(),
            unlockDoor: vi.fn(),
          },
        },
      })

      await manager.registerAccessory('homebridge-test', 'TestPlatform', accessory, deps)

      expect(PowerSourceServer.with).toHaveBeenCalledWith('Battery', 'Rechargeable')
    })

    it('seeds batChargeState to Unknown for a battery that has not reported one yet (#3982)', async () => {
      const deps = createMockDeps()
      const accessory = createMockAccessory({
        deviceType: {
          deviceType: 0x000A,
          name: 'DoorLock',
          with: vi.fn(() => ({
            deviceType: 0x000A,
            with: vi.fn(),
          })),
        } as any,
        clusters: {
          doorLock: { lockState: 1 },
          // asleep at startup: a battery, but no charge state reported yet
          powerSource: { batPercentRemaining: 180, batChargeLevel: 0 },
        },
        handlers: {
          doorLock: {
            lockDoor: vi.fn(),
            unlockDoor: vi.fn(),
          },
        },
      })

      await manager.registerAccessory('homebridge-test', 'TestPlatform', accessory, deps)

      // The seed must reach the endpoint's registration-time state - the
      // Rechargeable feature's conformance requires the attribute to exist
      const internal = deps.accessories.get('test-uuid-001') as any
      expect(internal.endpoint.options.powerSource.batChargeState).toBe(0)
      // 0 = PowerSource.BatChargeState.Unknown; the device's first real report
      // replaces it through a normal state update instead of being rejected
    })

    it('keeps a plugin-reported batChargeState instead of overwriting it with the seed', async () => {
      const deps = createMockDeps()
      const accessory = createMockAccessory({
        deviceType: {
          deviceType: 0x000A,
          name: 'DoorLock',
          with: vi.fn(() => ({
            deviceType: 0x000A,
            with: vi.fn(),
          })),
        } as any,
        clusters: {
          doorLock: { lockState: 1 },
          powerSource: { batPercentRemaining: 180, batChargeLevel: 0, batChargeState: 1 },
        },
        handlers: {
          doorLock: {
            lockDoor: vi.fn(),
            unlockDoor: vi.fn(),
          },
        },
      })

      await manager.registerAccessory('homebridge-test', 'TestPlatform', accessory, deps)

      const internal = deps.accessories.get('test-uuid-001') as any
      expect(internal.endpoint.options.powerSource.batChargeState).toBe(1)
    })

    it('seeds batFunctionalWhileCharging, which Rechargeable also requires (#3982)', async () => {
      const deps = createMockDeps()
      const accessory = createMockAccessory({
        deviceType: {
          deviceType: 0x000A,
          name: 'DoorLock',
          with: vi.fn(() => ({
            deviceType: 0x000A,
            with: vi.fn(),
          })),
        } as any,
        clusters: {
          doorLock: { lockState: 1 },
          powerSource: { batPercentRemaining: 180, batChargeLevel: 0 },
        },
        handlers: {
          doorLock: {
            lockDoor: vi.fn(),
            unlockDoor: vi.fn(),
          },
        },
      })

      await manager.registerAccessory('homebridge-test', 'TestPlatform', accessory, deps)

      // matter.js defaults this to false, so registration would succeed without
      // it - seeding it keeps the feature and both required attributes together
      // rather than depending on that default
      const internal = deps.accessories.get('test-uuid-001') as any
      expect(internal.endpoint.options.powerSource.batFunctionalWhileCharging).toBe(false)
    })

    it('keeps a plugin-reported batFunctionalWhileCharging', async () => {
      const deps = createMockDeps()
      const accessory = createMockAccessory({
        deviceType: {
          deviceType: 0x000A,
          name: 'DoorLock',
          with: vi.fn(() => ({
            deviceType: 0x000A,
            with: vi.fn(),
          })),
        } as any,
        clusters: {
          doorLock: { lockState: 1 },
          powerSource: { batPercentRemaining: 180, batFunctionalWhileCharging: true },
        },
        handlers: {
          doorLock: {
            lockDoor: vi.fn(),
            unlockDoor: vi.fn(),
          },
        },
      })

      await manager.registerAccessory('homebridge-test', 'TestPlatform', accessory, deps)

      const internal = deps.accessories.get('test-uuid-001') as any
      expect(internal.endpoint.options.powerSource.batFunctionalWhileCharging).toBe(true)
    })

    it('composes Battery from static battery facts alone, before any reading arrives (#3982)', async () => {
      const deps = createMockDeps()
      const accessory = createMockAccessory({
        deviceType: {
          deviceType: 0x000A,
          name: 'DoorLock',
          with: vi.fn(() => ({
            deviceType: 0x000A,
            with: vi.fn(),
          })),
        } as any,
        clusters: {
          doorLock: { lockState: 1 },
          // a sleeping device: the plugin knows the battery facts but has no
          // level or percentage yet. Gating on the live values would compose no
          // Battery feature, and the first real reading would then be rejected
          // for the life of the process - #3982 one level up.
          powerSource: {
            status: 0,
            order: 0,
            description: 'Battery',
            batReplaceability: 2,
            batPresent: true,
          },
        },
        handlers: {
          doorLock: {
            lockDoor: vi.fn(),
            unlockDoor: vi.fn(),
          },
        },
      })

      await manager.registerAccessory('homebridge-test', 'TestPlatform', accessory, deps)

      expect(PowerSourceServer.with).toHaveBeenCalledWith('Battery', 'Rechargeable')
    })

    it('gives a power source with no battery attributes the Wired feature', async () => {
      const deps = createMockDeps()
      const accessory = createMockAccessory({
        deviceType: {
          deviceType: 0x000A,
          name: 'DoorLock',
          with: vi.fn(() => ({
            deviceType: 0x000A,
            with: vi.fn(),
          })),
        } as any,
        clusters: {
          doorLock: { lockState: 1 },
          // no battery attribute, so a wired source - matter.js rejects a
          // PowerSource with neither feature, and the accessory with it
          powerSource: { status: 0, order: 0, description: 'AC Power' },
        },
        handlers: {
          doorLock: {
            lockDoor: vi.fn(),
            unlockDoor: vi.fn(),
          },
        },
      })

      await manager.registerAccessory('homebridge-test', 'TestPlatform', accessory, deps)

      expect(PowerSourceServer.with).toHaveBeenCalledWith('Wired')
      expect(PowerSourceServer.with).not.toHaveBeenCalledWith('Battery', 'Rechargeable')
    })
  })

  describe('parts get the same preparation as their parent', () => {
    // Child endpoints used to run a cut-down pipeline that only looked up
    // behaviors by cluster name. Everything the parent's preparation decides
    // was skipped, silently: a composed battery was never exposed, a
    // thermostat part had no thermostat cluster at all, and a dimmable part
    // declaring minLevel 0 still failed to register.

    function partsAccessory(part: Record<string, unknown>) {
      return createMockAccessory({
        deviceType: createChainableDeviceType({ deviceType: 0x000E, name: 'Aggregator' }),
        clusters: {},
        parts: [
          {
            id: 'child-1',
            displayName: 'Child One',
            deviceType: createChainableDeviceType({ deviceType: 0x0101, name: 'DimmableLight' }),
            ...part,
          },
        ],
      } as any)
    }

    it('composes a battery PowerSource declared on a part', async () => {
      const deps = createMockDeps()

      await manager.registerAccessory(
        'homebridge-test',
        'TestPlatform',
        partsAccessory({
          clusters: {
            onOff: { onOff: false },
            powerSource: { batPercentRemaining: 150 },
          },
        }),
        deps,
      )

      expect(PowerSourceServer.with).toHaveBeenCalledWith('Battery', 'Rechargeable')
    })

    it('advertises the PowerSource device type on the part endpoint', async () => {
      const deps = createMockDeps()

      await manager.registerAccessory(
        'homebridge-test',
        'TestPlatform',
        partsAccessory({
          clusters: {
            onOff: { onOff: false },
            powerSource: { batPercentRemaining: 150 },
          },
        }),
        deps,
      )

      // Composing the cluster is not enough - without the device type in the
      // descriptor no controller has a reason to read the battery.
      const internal = deps.accessories.get('test-uuid-001') as any
      expect(internal._parts[0].endpoint.advertisedDeviceTypes).toContain('PowerSource')
    })

    it('seeds the batChargeState of a part battery, as it does for the parent', async () => {
      const deps = createMockDeps()
      const accessory = partsAccessory({
        clusters: {
          powerSource: { batPercentRemaining: 150 },
        },
      })

      await manager.registerAccessory('homebridge-test', 'TestPlatform', accessory, deps)

      expect((accessory.parts![0].clusters as any).powerSource.batChargeState).toBe(0)
    })

    it('adds the feature-gated Thermostat cluster to a thermostat part', async () => {
      const deps = createMockDeps()

      await manager.registerAccessory(
        'homebridge-test',
        'TestPlatform',
        partsAccessory({
          deviceType: createChainableDeviceType({ deviceType: 0x0301, name: 'Thermostat' }),
          clusters: {
            thermostat: { occupiedHeatingSetpoint: 2000 },
          },
        }),
        deps,
      )

      // matter.js gates the cluster behind features, so the base device type
      // carries none - skipping this dropped the part's thermostat entirely.
      expect(applyThermostatFeatures).toHaveBeenCalledTimes(1)
      expect(detectThermostatFeatures).toHaveBeenCalledTimes(1)
    })

    it('applies the LevelControl lighting floor to a part', async () => {
      const deps = createMockDeps()

      await manager.registerAccessory(
        'homebridge-test',
        'TestPlatform',
        partsAccessory({
          clusters: {
            levelControl: { currentLevel: 0, minLevel: 0 },
          },
          handlers: {
            levelControl: {
              moveToLevel: vi.fn(),
            },
          },
        }),
        deps,
      )

      // Two calls: once for the parent, once for the part.
      expect(applyLevelControlLightingFloor).toHaveBeenCalledTimes(2)
    })
  })

  describe('composed parent (FixedLabel + wired PowerSource + tag list)', () => {
    // A parts-bearing (composed/BridgedNode) parent must carry a FixedLabel and,
    // unless the accessory declared its own PowerSource, a wired (AC) PowerSource
    // — Apple's controller needs both to finish per-accessory session setup.
    // Flat accessories get neither, and part endpoints carry a semantic tag list.

    it('a composed accessory gets a FixedLabel and a wired PowerSource on the parent', async () => {
      const deps = createMockDeps()
      const deviceType = createSpyDeviceType({ deviceType: 0x0100, name: 'OnOffLight' })
      const accessory = createMockAccessory({
        deviceType,
        parts: [
          createComposedPart(),
        ],
      } as any)

      await manager.registerAccessory('homebridge-test', 'TestPlatform', accessory, deps)

      // FixedLabelServer is composed onto the parent device type...
      expect(deviceType.with).toHaveBeenCalledWith(FixedLabelServer)
      // ...and a wired PowerSource is synthesized.
      expect(PowerSourceServer.with).toHaveBeenCalledWith('Wired')

      const internal = deps.accessories.get('test-uuid-001') as any
      expect(internal.endpoint.options.fixedLabel).toEqual({
        labelList: [
          { label: 'composed', value: 'true' },
        ],
      })
      // wiredCurrentType 0 = AC.
      expect(internal.endpoint.options.powerSource.wiredCurrentType).toBe(0)
    })

    it('a composed accessory that declares its own PowerSource (battery) keeps it and gets no wired PowerSource', async () => {
      const deps = createMockDeps()
      const accessory = createMockAccessory({
        deviceType: createSpyDeviceType({ deviceType: 0x0100, name: 'OnOffLight' }),
        clusters: {
          onOff: { onOff: false },
          powerSource: { batPercentRemaining: 200, batChargeLevel: 0 },
        },
        parts: [
          createComposedPart(),
        ],
      } as any)

      await manager.registerAccessory('homebridge-test', 'TestPlatform', accessory, deps)

      // The plugin's battery PowerSource is composed...
      expect(PowerSourceServer.with).toHaveBeenCalledWith('Battery', 'Rechargeable')
      // ...and our wired PowerSource must never overwrite it.
      expect(PowerSourceServer.with).not.toHaveBeenCalledWith('Wired')
      const internal = deps.accessories.get('test-uuid-001') as any
      // The plugin's battery cluster state survives, untouched by a wired override.
      expect(internal.endpoint.options.powerSource.batPercentRemaining).toBe(200)
      expect(internal.endpoint.options.powerSource.wiredCurrentType).toBeUndefined()
    })

    it('a flat accessory (no parts) gets no FixedLabel or synthesized PowerSource', async () => {
      const deps = createMockDeps()
      const deviceType = createSpyDeviceType({ deviceType: 0x0100, name: 'OnOffLight' })
      const accessory = createMockAccessory({ deviceType })

      await manager.registerAccessory('homebridge-test', 'TestPlatform', accessory, deps)

      expect(deviceType.with).not.toHaveBeenCalledWith(FixedLabelServer)
      expect(PowerSourceServer.with).not.toHaveBeenCalledWith('Wired')
      const internal = deps.accessories.get('test-uuid-001') as any
      expect(internal.endpoint.options.fixedLabel).toBeUndefined()
      expect(internal.endpoint.options.powerSource).toBeUndefined()
    })

    it('part endpoints carry a tag list', async () => {
      const deps = createMockDeps()
      const accessory = createMockAccessory({
        deviceType: createSpyDeviceType({ deviceType: 0x0100, name: 'OnOffLight' }),
        parts: [
          createComposedPart('outlet-1'),
        ],
      } as any)

      await manager.registerAccessory('homebridge-test', 'TestPlatform', accessory, deps)

      // The part's Descriptor gains the TagList feature...
      expect(DescriptorServer.with).toHaveBeenCalledWith('TagList')
      // ...and the part endpoint carries a Number-namespace (7) tag per part index.
      const internal = deps.accessories.get('test-uuid-001') as any
      expect(internal._parts[0].endpoint.options.descriptor.tagList).toEqual([
        {
          mfgCode: null,
          namespaceId: 7,
          tag: 0,
          label: 'Part outlet-1',
        },
      ])
    })

    it('builds the parent together with its parts, rather than adding them afterwards', async () => {
      // matter.js checks a device type's required parts when the endpoint is
      // constructed. Added one at a time afterwards, the parts of a solar power
      // or battery storage device were not there yet, and every restart logged
      // the composition as broken
      const deps = createMockDeps()
      const accessory = createMockAccessory({
        deviceType: createSpyDeviceType({ deviceType: 0x0100, name: 'OnOffLight' }),
        parts: [
          createComposedPart('outlet-1'),
          createComposedPart('outlet-2'),
        ],
      } as any)

      await manager.registerAccessory('homebridge-test', 'TestPlatform', accessory, deps)

      const internal = deps.accessories.get('test-uuid-001') as any
      expect(internal.endpoint.options.parts).toEqual(internal._parts.map((part: any) => part.endpoint))
      expect(internal.endpoint.add).not.toHaveBeenCalled()
    })

    it('builds a parent with no parts as before', async () => {
      const deps = createMockDeps()
      const accessory = createMockAccessory({})

      await manager.registerAccessory('homebridge-test', 'TestPlatform', accessory, deps)

      const internal = deps.accessories.get('test-uuid-001') as any
      expect(internal.endpoint.options).not.toHaveProperty('parts')
    })
  })

  describe('bridged firmware version (BDBI software version)', () => {
    // The firmwareRevision every plugin already provides is surfaced to
    // controllers via BridgedDeviceBasicInformation, so e.g. Apple Home can
    // show the bridged device's firmware in the accessory details.

    it('maps firmwareRevision to softwareVersionString with a derived numeric softwareVersion', async () => {
      const deps = createMockDeps()
      const accessory = createMockAccessory({ firmwareRevision: '1.7.5-g9979d16' } as any)

      await manager.registerAccessory('homebridge-test', 'TestPlatform', accessory, deps)

      const bdbi = (deps.accessories.get('test-uuid-001') as any).endpoint.options.bridgedDeviceBasicInformation
      expect(bdbi.softwareVersionString).toBe('1.7.5-g9979d16')
      // (1 << 16) | (7 << 8) | 5
      expect(bdbi.softwareVersion).toBe(67333)
    })

    it('keeps the string but omits the numeric version when no semver triplet leads the string', async () => {
      const deps = createMockDeps()
      const accessory = createMockAccessory({ firmwareRevision: 'build-2026' } as any)

      await manager.registerAccessory('homebridge-test', 'TestPlatform', accessory, deps)

      const bdbi = (deps.accessories.get('test-uuid-001') as any).endpoint.options.bridgedDeviceBasicInformation
      expect(bdbi.softwareVersionString).toBe('build-2026')
      expect(bdbi.softwareVersion).toBeUndefined()
    })

    it('encodes a large major that still fits 16 bits as an unsigned value', async () => {
      const deps = createMockDeps()
      const accessory = createMockAccessory({ firmwareRevision: '40000.0.0' } as any)

      await manager.registerAccessory('homebridge-test', 'TestPlatform', accessory, deps)

      const bdbi = (deps.accessories.get('test-uuid-001') as any).endpoint.options.bridgedDeviceBasicInformation
      expect(bdbi.softwareVersionString).toBe('40000.0.0')
      // 40000 sets the sign bit under a plain 32-bit shift; the value must stay unsigned
      expect(bdbi.softwareVersion).toBe(40000 * 0x10000)
    })

    it('omits the numeric version when the major does not fit 16 bits', async () => {
      const deps = createMockDeps()
      const accessory = createMockAccessory({ firmwareRevision: '70000.0.0' } as any)

      await manager.registerAccessory('homebridge-test', 'TestPlatform', accessory, deps)

      const bdbi = (deps.accessories.get('test-uuid-001') as any).endpoint.options.bridgedDeviceBasicInformation
      expect(bdbi.softwareVersionString).toBe('70000.0.0')
      expect(bdbi.softwareVersion).toBeUndefined()
    })

    it('omits the numeric version when minor or patch exceeds 255', async () => {
      const deps = createMockDeps()
      const accessory = createMockAccessory({ firmwareRevision: '1.7.300' } as any)

      await manager.registerAccessory('homebridge-test', 'TestPlatform', accessory, deps)

      const bdbi = (deps.accessories.get('test-uuid-001') as any).endpoint.options.bridgedDeviceBasicInformation
      expect(bdbi.softwareVersionString).toBe('1.7.300')
      expect(bdbi.softwareVersion).toBeUndefined()
    })

    it('truncates softwareVersionString to the 64-character spec limit', async () => {
      const deps = createMockDeps()
      const longRevision = `1.2.3+${'a'.repeat(80)}`
      const accessory = createMockAccessory({ firmwareRevision: longRevision } as any)

      await manager.registerAccessory('homebridge-test', 'TestPlatform', accessory, deps)

      const bdbi = (deps.accessories.get('test-uuid-001') as any).endpoint.options.bridgedDeviceBasicInformation
      expect(bdbi.softwareVersionString).toBe(longRevision.slice(0, 64))
      expect(bdbi.softwareVersionString).toHaveLength(64)
      expect(bdbi.softwareVersion).toBe((1 << 16) | (2 << 8) | 3)
    })

    it('sets neither field when the accessory has no firmwareRevision', async () => {
      const deps = createMockDeps()
      const accessory = createMockAccessory()

      await manager.registerAccessory('homebridge-test', 'TestPlatform', accessory, deps)

      const bdbi = (deps.accessories.get('test-uuid-001') as any).endpoint.options.bridgedDeviceBasicInformation
      expect(bdbi.softwareVersionString).toBeUndefined()
      expect(bdbi.softwareVersion).toBeUndefined()
    })
  })

  describe('unregisterAccessory', () => {
    it('should remove an accessory from the map', async () => {
      const deps = createMockDeps()
      const accessory = createMockAccessory()

      // Register first
      await manager.registerAccessory('homebridge-test', 'TestPlatform', accessory, deps)
      expect(deps.accessories.size).toBe(1)

      // Unregister
      await manager.unregisterAccessory('test-uuid-001', deps)
      expect(deps.accessories.size).toBe(0)
    })

    it('should bump the bridge configuration version when commissioned', async () => {
      const increaseConfigurationVersion = vi.fn()
      const deps = createMockDeps({
        isCommissioned: () => true,
      })
      const serverNode = deps.getServerNode() as any
      serverNode.act = vi.fn(async (fn: any) => fn({
        get: vi.fn(() => ({ increaseConfigurationVersion })),
      }))
      const accessory = createMockAccessory()

      await manager.registerAccessory('homebridge-test', 'TestPlatform', accessory, deps)
      await manager.unregisterAccessory('test-uuid-001', deps)

      // once for register, once for unregister
      expect(increaseConfigurationVersion).toHaveBeenCalledTimes(2)
    })

    it('should handle unregistering a non-existent accessory gracefully', async () => {
      const deps = createMockDeps()

      // Should not throw
      await expect(manager.unregisterAccessory('non-existent', deps)).resolves.not.toThrow()
    })

    it('should close the endpoint when unregistering', async () => {
      const deps = createMockDeps()
      const accessory = createMockAccessory()

      await manager.registerAccessory('homebridge-test', 'TestPlatform', accessory, deps)

      const registered = deps.accessories.get('test-uuid-001')!
      const closeSpy = vi.fn()
      registered.endpoint = { close: closeSpy } as any

      await manager.unregisterAccessory('test-uuid-001', deps)

      expect(closeSpy).toHaveBeenCalled()
    })

    it('should remove from cache when unregistering', async () => {
      const mockCache = {
        retain: vi.fn(),
        release: vi.fn(),
        hasCached: vi.fn(() => false),
        getCached: vi.fn(),
        removeCached: vi.fn(),
        requestSave: vi.fn(),
      }
      const deps = createMockDeps({ accessoryCache: mockCache as any })
      const accessory = createMockAccessory()

      await manager.registerAccessory('homebridge-test', 'TestPlatform', accessory, deps)
      await manager.unregisterAccessory('test-uuid-001', deps)

      expect(mockCache.removeCached).toHaveBeenCalledWith('test-uuid-001')
      // requestSave called twice: once for register, once for unregister
      expect(mockCache.requestSave).toHaveBeenCalledTimes(2)
    })
  })
})

describe('accessory information longer than Matter allows (#4016)', () => {
  it('is shortened to fit, rather than failing registration under a matter.js attribute name', () => {
    const manager = new AccessoryManager()
    const accessory = createMockAccessory({
      displayName: 'Switch',
      manufacturer: 'Virtual Matter Accessories Incorporated',
      model: 'Virtual Accessory - OnOffLightSwitch',
      serialNumber: 'SN-0123456789-0123456789-0123456789',
    })

    const info = (manager as any).createEndpointOptions(accessory, {}).bridgedDeviceBasicInformation

    expect(info.vendorName).toBe('Virtual Matter Accessories Incor')
    expect(info.productName).toBe('Virtual Accessory - OnOffLightSw')
    expect(info.serialNumber).toBe('SN-0123456789-0123456789-0123456')
    for (const value of [
      info.vendorName,
      info.productName,
      info.serialNumber,
      info.nodeLabel,
    ]) {
      expect(value.length).toBeLessThanOrEqual(32)
    }
  })

  it('leaves values that already fit alone', () => {
    const manager = new AccessoryManager()
    const accessory = createMockAccessory({ manufacturer: 'Acme', model: 'Switch One', serialNumber: 'SN1' })

    const info = (manager as any).createEndpointOptions(accessory, {}).bridgedDeviceBasicInformation

    expect(info).toMatchObject({ vendorName: 'Acme', productName: 'Switch One', serialNumber: 'SN1' })
  })
})

describe('colour lights on matter.js 0.18', () => {
  // The colour light device types require ColorControl's RemainingTime, and
  // matter.js 0.18 flags an endpoint that leaves it out
  it('gives ColorControl a RemainingTime when the plugin did not set one', () => {
    const manager = new AccessoryManager()
    const accessory = createMockAccessory({
      clusters: {
        colorControl: { colorTemperatureMireds: 250 },
      } as any,
    })

    const options = (manager as any).createEndpointOptions(accessory, {})

    expect(options.colorControl).toEqual({ colorTemperatureMireds: 250, remainingTime: 0 })
    expect((accessory.clusters as any).colorControl.remainingTime).toBeUndefined()
  })

  it('keeps a RemainingTime the plugin set, and adds nothing to an accessory without colour', () => {
    const manager = new AccessoryManager()

    const withColour = (manager as any).createEndpointOptions(createMockAccessory({
      clusters: {
        colorControl: { remainingTime: 5 },
      } as any,
    }), {})
    const withoutColour = (manager as any).createEndpointOptions(createMockAccessory({
      clusters: {
        onOff: { onOff: true },
      } as any,
    }), {})

    expect(withColour.colorControl.remainingTime).toBe(5)
    expect(withoutColour.colorControl).toBeUndefined()
  })
})
