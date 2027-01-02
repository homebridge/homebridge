import type { MockInstance } from 'vitest'

import type { API, MatterAPI, MatterRegistrationResult } from './api.js'
import type { MatterAccessory, MatterConfig } from './matter/types.js'

import { createSocket } from 'node:dgram'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { platform, tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { PluginType } from './api.js'
import { ChildBridgeFork } from './childBridgeFork.js'
import { ChildBridgeMatterManager } from './matter/ChildBridgeMatterManager.js'
import { MatterBridgeManager } from './matter/MatterBridgeManager.js'
import { PluginManager } from './pluginManager.js'
import { Server } from './server.js'
import { User } from './user.js'

const LOOPBACK = platform() === 'darwin'
  ? 'lo0'
  : 'lo'

const PLUGIN = `
export default (api) => {
  globalThis.matterResultProbe = api
  api.registerPlatform('homebridge-result-probe', 'ResultProbe', class {
    configureAccessory() {}
  })
}
`

/**
 * What api.matter.registerPlatformAccessories() resolves with, as a plugin gets it: a plugin loaded
 * from disk by the real main bridge or child bridge code, with real matter.js servers on real ports.
 */
describe('the result of a Matter registration on real Matter servers', () => {
  let root: string
  let pluginPath: string
  let stops: (() => Promise<unknown>)[] = []
  let logSpies: MockInstance[] = []
  let sequence = 0

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'hb-matter-result-'))
    User.setStoragePath(root)
    pluginPath = join(root, 'plugins', 'homebridge-result-probe')
    mkdirSync(pluginPath, { recursive: true })
    writeFileSync(join(pluginPath, 'index.js'), PLUGIN)
    writeFileSync(join(pluginPath, 'package.json'), JSON.stringify({
      name: 'homebridge-result-probe',
      version: '1.0.0',
      type: 'module',
      main: 'index.js',
      keywords: ['homebridge-plugin'],
      engines: { homebridge: '>=2.0.0' },
    }))
  })

  beforeEach(() => {
    logSpies = [
      vi.spyOn(console, 'log').mockImplementation(() => {}),
      vi.spyOn(console, 'error').mockImplementation(() => {}),
    ]
  })

  afterEach(async () => {
    for (const stop of stops.reverse()) {
      await stop()
    }
    stops = []
    delete (globalThis as any).matterResultProbe
    vi.restoreAllMocks()
  })

  afterAll(() => {
    rmSync(root, { recursive: true, force: true })
  })

  const api = (): API => (globalThis as any).matterResultProbe
  const matter = (): MatterAPI => api().matter!

  /** Everything Homebridge logged in this test. */
  const logged = () => logSpies.flatMap(spy => spy.mock.calls).flat().join('\n')

  /** Take a free UDP port, and keep it as another program would, or let go of it. */
  async function takePort(keep: boolean): Promise<number> {
    const socket = createSocket('udp6')
    await new Promise<void>((resolve, reject) => {
      socket.once('error', reject)
      socket.bind(0, resolve)
    })
    const { port } = socket.address()
    const close = () => new Promise<void>(resolve => socket.close(resolve))
    if (keep) {
      stops.push(close)
    } else {
      await close()
    }
    return port
  }
  const freePort = () => takePort(false)
  const heldPort = () => takePort(true)

  function bridgeConfig(matterConfig: MatterConfig) {
    return {
      name: 'Result probe',
      username: `0E:0E:0E:0E:1E:${String(++sequence).padStart(2, '0')}`,
      pin: '031-45-154',
      bind: [LOOPBACK],
      // only the Matter side is under test, so no HAP bridge goes on the network
      hap: { enabled: false },
      matter: matterConfig,
    }
  }

  /** Both take the only port that there is for the vacuums, and give what stops the bridge. */
  async function startMainBridge(matterConfig: MatterConfig, vacuumPort: number): Promise<() => Promise<void>> {
    writeFileSync(User.configPath(), JSON.stringify({
      bridge: {
        ...bridgeConfig(matterConfig),
        disableIpc: true,
      },
      matterPorts: { start: vacuumPort, end: vacuumPort },
      accessories: [],
      platforms: [
        { platform: 'ResultProbe' },
      ],
    }))
    const server = new Server({ hideQRCode: true, customPluginPath: pluginPath, strictPluginResolution: true })
    const stop = stopOnce(() => server.teardown())
    // after its own range Homebridge takes any port above it, so those are given away
    for (let port = vacuumPort + 1; port <= 65535; port++) {
      ;(server as any).externalPortService.reserveMatterPort(port)
    }
    await server.start()
    return stop
  }

  async function startChildBridge(matterConfig: MatterConfig, vacuumPort: number): Promise<() => Promise<void>> {
    const fork = new ChildBridgeFork()
    // the parent process answers these: here it has one port
    let owner: string | undefined
    vi.spyOn(fork, 'requestMatterPort').mockImplementation(async (id) => {
      owner ??= id
      return owner === id
        ? vacuumPort
        : undefined
    })
    vi.spyOn(fork, 'releaseMatterPort').mockImplementation((id) => {
      owner = owner === id
        ? undefined
        : owner
    })
    const bridge = bridgeConfig(matterConfig)
    const stop = stopOnce(() => fork.shutdown())
    await fork.loadPlugin({
      type: PluginType.PLATFORM,
      identifier: 'ResultProbe',
      pluginPath,
      pluginConfig: [
        { platform: 'ResultProbe' },
      ],
      bridgeConfig: bridge,
      homebridgeConfig: { bridge, accessories: [], platforms: [] },
      bridgeOptions: {
        cachedAccessoriesDir: User.cachedAccessoryPath(),
        cachedAccessoriesItemName: `cachedAccessories.${bridge.username.replaceAll(':', '')}`,
        externalAccessoriesItemName: `externalAccessories.${bridge.username.replaceAll(':', '')}`,
        hideQRCode: true,
      },
    } as unknown as Parameters<ChildBridgeFork['loadPlugin']>[0])
    await fork.startBridge()
    return stop
  }

  function stopOnce(action: () => unknown): () => Promise<void> {
    let running = true
    const stop = async (): Promise<void> => {
      if (running) {
        running = false
        await action()
      }
    }
    stops.push(stop)
    return stop
  }

  function light(name: string, changes: Partial<MatterAccessory> = {}): MatterAccessory {
    return {
      UUID: api().hap.uuid.generate(name),
      displayName: name,
      deviceType: matter().deviceTypes.OnOffLight,
      manufacturer: 'Test',
      model: 'Test',
      serialNumber: 'T-1',
      context: {},
      clusters: {
        onOff: { onOff: false },
      },
      ...changes,
    }
  }

  function vacuum(name: string): MatterAccessory {
    return light(name, {
      // each has its own server, so its own storage folder: not one of an earlier test
      UUID: api().hap.uuid.generate(`${name} ${sequence}`),
      deviceType: matter().deviceTypes.RoboticVacuumCleaner,
      clusters: {
        rvcRunMode: {
          supportedModes: [
            {
              label: 'Idle',
              mode: 0,
              modeTags: [
                { value: 0x4000 },
              ],
            },
            {
              label: 'Cleaning',
              mode: 1,
              modeTags: [
                { value: 0x4001 },
              ],
            },
          ],
          currentMode: 0,
        },
        rvcOperationalState: {
          operationalState: 0,
          operationalStateList: [
            { operationalStateId: 0 },
            { operationalStateId: 1 },
            { operationalStateId: 2 },
            { operationalStateId: 3 },
          ],
          operationalError: { errorStateId: 0 },
        },
      },
    })
  }

  const register = (accessories: unknown[], platformName = 'ResultProbe') =>
    matter().registerPlatformAccessories('homebridge-result-probe', platformName, accessories as MatterAccessory[]) as Promise<MatterRegistrationResult>

  const isRegistered = async (accessory: MatterAccessory, cluster = 'onOff') =>
    await matter().getAccessoryState(accessory.UUID, cluster) !== undefined

  describe.each([
    { name: 'the main bridge', manager: MatterBridgeManager, start: startMainBridge },
    { name: 'a child bridge', manager: ChildBridgeMatterManager, start: startChildBridge },
  ])('on $name', ({ manager, start }) => {
    it('gives an empty list when every accessory is registered, also one by one', async () => {
      await start({ port: await freePort() }, await freePort())
      const [one, two, three] = [
        light('One'),
        light('Two'),
        light('Three'),
      ]

      expect(await register([one, two])).toEqual({ failed: [] })
      expect(await register([three])).toEqual({ failed: [] })
      expect(await register([])).toEqual({ failed: [] })

      expect(await Promise.all([one, two, three].map(accessory => isRegistered(accessory)))).toEqual([true, true, true])
    }, 20000)

    it('names each accessory that the checks or the bridge refuse, and registers the others', async () => {
      await start({ port: await freePort() }, await freePort())
      const first = light('First')
      const noSerial = light('No serial number', { serialNumber: '' })
      const noUUID = light('No UUID', { UUID: undefined })
      const badLevel = light('Bad level', {
        deviceType: matter().deviceTypes.DimmableLight,
        clusters: {
          onOff: { onOff: false },
          levelControl: { currentLevel: 100, onLevel: 300 },
        },
      })
      const badPart = light('Bad part', {
        parts: [
          {
            id: 'outlet-1',
            displayName: 'Outlet',
            deviceType: matter().deviceTypes.DimmableLight,
            clusters: badLevel.clusters!,
          },
        ],
      })
      const sameUUID = light('Same UUID', { UUID: first.UUID })
      const last = light('Last')

      const { failed } = await register([
        first,
        noSerial,
        noUUID,
        badLevel,
        badPart,
        sameUUID,
        last,
      ])

      expect(failed).toEqual([
        { UUID: noSerial.UUID, displayName: 'No serial number', reason: `Matter accessory 'No serial number' (${noSerial.UUID}) missing required 'serialNumber' field` },
        { UUID: '', displayName: 'No UUID', reason: 'Matter accessory missing required \'UUID\' field' },
        {
          UUID: badLevel.UUID,
          displayName: 'Bad level',
          reason: expect.stringMatching(/^levelControl\.onLevel: Value 300 is above /),
        },
        { UUID: badPart.UUID, displayName: 'Bad part', reason: 'Error initializing part outlet-1 (the Homebridge log says why)' },
        { UUID: first.UUID, displayName: 'Same UUID', reason: `Matter accessory with UUID "${first.UUID}" is already registered.` },
      ])
      expect(await isRegistered(first)).toBe(true)
      expect(await isRegistered(badLevel)).toBe(false)
      expect(await isRegistered(last)).toBe(true)

      // the log still says what it said, with the name of the call in front
      expect(logged()).toContain(`registerPlatformAccessories (homebridge-result-probe/ResultProbe): ${failed[0].reason}`)
      expect(logged()).toContain('homebridge-result-probe: 2 of 7 Matter accessories failed validation')
      expect(logged()).toContain('Skipped Matter accessory Bad level')
      expect(logged()).toContain('Failed to register Matter accessory Bad level:')
    }, 20000)

    it('names every accessory when the checks refuse them all, whatever the plugin passed', async () => {
      await start({ port: await freePort() }, await freePort())

      expect(await register([
        light('No model', { model: '' }),
        undefined,
        { UUID: 5 },
      ])).toEqual({
        failed: [
          {
            UUID: light('No model').UUID,
            displayName: 'No model',
            reason: expect.stringContaining('missing required \'model\' field'),
          },
          {
            UUID: '',
            displayName: '',
            reason: expect.any(String),
          },
          { UUID: '', displayName: '', reason: 'Matter accessory \'5\' missing required \'displayName\' field' },
        ],
      })
    }, 20000)

    it('does not list an accessory registered for a platform nobody knows: it works until the next start', async () => {
      await start({ port: await freePort() }, await freePort())
      const accessory = light('Lost')

      expect(await register([accessory], 'WrongName')).toEqual({ failed: [] })

      expect(await isRegistered(accessory)).toBe(true)
      expect(logged()).toContain('The platform couldn\'t be found though!')
    }, 20000)

    it('names a vacuum whose own server can not start', async () => {
      const port = await heldPort()
      await start({ port: await freePort() }, port)
      const [broken, lamp] = [
        vacuum('Broken'),
        light('Lamp'),
      ]

      expect(await register([broken, lamp])).toEqual({
        failed: [
          {
            UUID: broken.UUID,
            displayName: 'Broken',
            reason: expect.stringContaining('already in use'),
          },
        ],
      })
      expect(await isRegistered(lamp)).toBe(true)
    }, 30000)

    it('names a vacuum that gets no port, and one that is published already', async () => {
      await start({ port: await freePort() }, await freePort())
      const [first, second] = [
        vacuum('First'),
        vacuum('Second'),
      ]

      expect(await register([first, second])).toEqual({
        failed: [
          { UUID: second.UUID, displayName: 'Second', reason: 'Failed to allocate Matter port for external Matter accessory Second' },
        ],
      })
      expect(await isRegistered(first, 'rvcRunMode')).toBe(true)
      expect(await register([first])).toEqual({
        failed: [
          { UUID: first.UUID, displayName: 'First', reason: `External Matter accessory First (${first.UUID}) is already published` },
        ],
      })
    }, 30000)

    it('names every accessory when Homebridge itself fails on the call', async () => {
      await start({ port: await freePort() }, await freePort())
      const [lamp, robot] = [
        light('Lamp'),
        vacuum('Robot'),
      ]
      vi.spyOn(PluginManager.prototype, 'getPlugin').mockImplementation(() => {
        throw new Error('no plugins here')
      })
      vi.spyOn(manager.prototype, 'handlePublishExternalAccessories').mockRejectedValue(new Error('no publishing here'))

      expect(await register([lamp, robot])).toEqual({
        failed: [
          { UUID: lamp.UUID, displayName: 'Lamp', reason: 'no plugins here' },
          { UUID: robot.UUID, displayName: 'Robot', reason: 'no publishing here' },
        ],
      })
    }, 20000)

    describe('that only publishes accessories on their own', () => {
      const externalsOnly = { enabled: false, externalsOnly: true }

      it('names an accessory that belongs on the bridge, and publishes a vacuum', async () => {
        await start(externalsOnly, await freePort())
        const [lamp, robot] = [
          light('Lamp'),
          vacuum('Robot'),
        ]

        expect(await register([lamp, robot])).toEqual({
          failed: [
            {
              UUID: lamp.UUID,
              displayName: 'Lamp',
              reason: expect.stringContaining('externalsOnly'),
            },
          ],
        })
        expect(await isRegistered(robot, 'rvcRunMode')).toBe(true)
      }, 30000)

      it('names every accessory once Homebridge is shutting down, and does not wait for ever', async () => {
        const stop = await start(externalsOnly, await freePort())
        const [lamp, robot] = [
          light('Lamp'),
          vacuum('Robot'),
        ]
        await stop()

        expect(await register([lamp, robot])).toEqual({
          failed: [
            {
              UUID: lamp.UUID,
              displayName: 'Lamp',
              reason: expect.stringContaining('shutting down'),
            },
            {
              UUID: robot.UUID,
              displayName: 'Robot',
              reason: expect.stringContaining('shutting down'),
            },
          ],
        })
      }, 15000)
    })
  })
})
