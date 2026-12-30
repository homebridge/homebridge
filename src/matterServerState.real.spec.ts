import type { Socket } from 'node:dgram'
import type { MockInstance } from 'vitest'

import type { API, MatterServerState } from './api.js'
import type { MatterConfig } from './matter/types.js'

import { createSocket } from 'node:dgram'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { platform, tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { PluginType } from './api.js'
import { ChildBridgeFork } from './childBridgeFork.js'
import { MatterServer } from './matter/server.js'
import { Server } from './server.js'
import { User } from './user.js'

const LOOPBACK = platform() === 'darwin'
  ? 'lo0'
  : 'lo'

/** The moments a plugin can ask, in the order Homebridge reaches them. */
type Moment = 'initialiser' | 'constructor' | 'configureMatterAccessory' | 'didFinishLaunching'

/** What the plugin below saw. It is loaded from disk like any plugin, so it reports through a global. */
interface Probe {
  api?: API
  states: Partial<Record<Moment, MatterServerState>>
  /** Work that the initialiser function begins, and does not wait for. */
  begin?: () => void
}

const PLUGIN = `
export default (api) => {
  const probe = globalThis.matterStateProbe
  probe.api = api
  probe.states.initialiser = api.getMatterServerState()
  probe.begin?.()
  api.registerPlatform('homebridge-state-probe', 'StateProbe', class {
    constructor() {
      probe.states.constructor = api.getMatterServerState()
      api.on('didFinishLaunching', () => {
        probe.states.didFinishLaunching = api.getMatterServerState()
      })
    }

    configureAccessory() {}

    configureMatterAccessory() {
      probe.states.configureMatterAccessory = api.getMatterServerState()
    }
  })
}
`

/**
 * api.getMatterServerState() as a plugin sees it: a plugin loaded from disk by the real main bridge
 * or child bridge code, with a real matter.js server on a real port of this machine.
 */
describe('getMatterServerState on a real Matter server', () => {
  let root: string
  let pluginPath: string
  let probe: Probe
  let stops: (() => Promise<unknown>)[] = []
  let sequence = 0
  let logSpies: MockInstance[] = []
  let forks: { fork: ChildBridgeFork, started: Promise<void> }[] = []

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'hb-matter-state-'))
    User.setStoragePath(root)
    pluginPath = join(root, 'plugins', 'homebridge-state-probe')
    mkdirSync(pluginPath, { recursive: true })
    writeFileSync(join(pluginPath, 'index.js'), PLUGIN)
    writeFileSync(join(pluginPath, 'package.json'), JSON.stringify({
      name: 'homebridge-state-probe',
      version: '1.0.0',
      type: 'module',
      main: 'index.js',
      keywords: ['homebridge-plugin'],
      engines: { homebridge: '>=2.0.0' },
    }))
  })

  beforeEach(() => {
    // the servers print their pairing codes, and a failed start its error
    logSpies = [
      vi.spyOn(console, 'log').mockImplementation(() => {}),
      vi.spyOn(console, 'error').mockImplementation(() => {}),
    ]
    probe = {
      states: Object.create(null),
    }
    ;(globalThis as any).matterStateProbe = probe
  })

  afterEach(async () => {
    for (const stop of stops.reverse()) {
      await stop()
    }
    stops = []
    forks = []
    delete (globalThis as any).matterStateProbe
    vi.restoreAllMocks()
  })

  afterAll(() => {
    rmSync(root, { recursive: true, force: true })
  })

  /** Hold a UDP port, as another program would. */
  async function holdPort(wanted = 0, type: 'udp4' | 'udp6' = 'udp6'): Promise<{ port: number, release: () => Promise<void> }> {
    const socket: Socket = createSocket(type)
    await new Promise<void>((resolve, reject) => {
      socket.once('error', reject)
      socket.bind(wanted, resolve)
    })
    let open = true
    const release = async (): Promise<void> => {
      if (open) {
        open = false
        await new Promise<void>(resolve => socket.close(resolve))
      }
    }
    stops.push(release)
    return { port: socket.address().port, release }
  }

  async function freePort(): Promise<number> {
    const { port, release } = await holdPort()
    await release()
    return port
  }

  function bridgeConfig(matter: MatterConfig | undefined) {
    return {
      name: 'State probe',
      username: `0E:0E:0E:0E:0E:${String(++sequence).padStart(2, '0')}`,
      pin: '031-45-154',
      bind: [LOOPBACK],
      // only the Matter side is under test, so no HAP bridge goes on the network
      hap: { enabled: false },
      matter,
    }
  }

  async function startMainBridge(matter: MatterConfig | undefined, bridge = bridgeConfig(matter)) {
    writeFileSync(User.configPath(), JSON.stringify({
      bridge: { ...bridge, disableIpc: true },
      accessories: [],
      platforms: [
        { platform: 'StateProbe' },
      ],
    }))
    const server = new Server({ hideQRCode: true, customPluginPath: pluginPath, strictPluginResolution: true })
    let running = true
    const stop = async (): Promise<void> => {
      if (running) {
        running = false
        await server.teardown()
      }
    }
    stops.push(stop)
    await server.start()
    return {
      bridge,
      stop,
      manager: () => (server as any).matterManager,
    }
  }

  /**
   * @param matter - the matter block of the child bridge
   * @param options - for a second start, or a port that Homebridge chooses
   * @param options.bridge - the bridge of an earlier start
   * @param options.allocatedPort - what the parent process answers when it is asked for a Matter port
   */
  async function startChildBridge(matter: MatterConfig | undefined, options: { bridge?: ReturnType<typeof bridgeConfig>, allocatedPort?: number } = {}) {
    const fork = new ChildBridgeFork()
    vi.spyOn(fork, 'requestMatterPort').mockResolvedValue(options.allocatedPort)
    const bridge = {
      ...(options.bridge ?? bridgeConfig(undefined)),
      matter: matter && { ...matter },
    }
    let running = true
    const stop = async (): Promise<void> => {
      if (running) {
        running = false
        await fork.shutdown()
      }
    }
    stops.push(stop)
    await fork.loadPlugin({
      type: PluginType.PLATFORM,
      identifier: 'StateProbe',
      pluginPath,
      pluginConfig: [
        { platform: 'StateProbe' },
      ],
      bridgeConfig: bridge,
      homebridgeConfig: { bridge, accessories: [], platforms: [] },
      bridgeOptions: {
        cachedAccessoriesDir: User.cachedAccessoryPath(),
        cachedAccessoriesItemName: `cachedAccessories.${bridge.username.replaceAll(':', '')}`,
        externalAccessoriesItemName: `externalAccessories.${bridge.username.replaceAll(':', '')}`,
        hideQRCode: true,
      },
    } as Parameters<ChildBridgeFork['loadPlugin']>[0])
    const started = fork.startBridge()
    forks.push({ fork, started })
    await started
    return {
      bridge,
      stop,
      manager: () => (fork as any).matterManager,
    }
  }

  function light() {
    const { matter, hap } = probe.api!
    return {
      UUID: hap.uuid.generate('state-probe-light'),
      displayName: 'Light',
      deviceType: matter!.deviceTypes.OnOffLight,
      manufacturer: 'Test',
      model: 'Test',
      serialNumber: 'T-1',
      context: {},
      clusters: {
        onOff: { onOff: false },
      },
    }
  }

  const registerLight = () => probe.api!.matter!.registerPlatformAccessories('homebridge-state-probe', 'StateProbe', [
    light(),
  ])
  const state = () => probe.api!.getMatterServerState()

  /** Everything Homebridge logged in this test. */
  const logged = () => logSpies.flatMap(spy => spy.mock.calls).flat().join('\n')

  /** Whether the bridge's server is on the network, which the state does not say. */
  const isOnline = (manager: any): boolean => manager.matterServer.isServerRunning()

  /** End the real node behind Homebridge's back, as matter.js does after an internal error. */
  async function closeNode(manager: any): Promise<void> {
    await manager.matterServer.serverNode.close()
  }

  describe('the main bridge', () => {
    it('is ready from the constructor on, also for a restored accessory, and stopped after the shutdown', async () => {
      const first = await startMainBridge({ port: await freePort() })
      expect(probe.states).toEqual({ initialiser: 'starting', constructor: 'ready', didFinishLaunching: 'ready' })
      await registerLight()
      await first.stop()
      expect(state()).toBe('stopped')

      // the second start hands the light back from the cache
      probe.states = Object.create(null)
      await startMainBridge(undefined, first.bridge)

      expect(probe.states).toEqual({
        initialiser: 'starting',
        constructor: 'ready',
        configureMatterAccessory: 'ready',
        didFinishLaunching: 'ready',
      })
    }, 30000)

    it('has failed from the constructor on when its port is in use, and a registration is refused', async () => {
      const { port } = await holdPort()

      await startMainBridge({ port })

      expect(probe.states).toEqual({ initialiser: 'starting', constructor: 'failed', didFinishLaunching: 'failed' })
      expect(probe.api!.isMatterEnabled()).toBe(true)
      const refused = await registerLight().then(() => undefined, (error: Error) => error.message)
      expect(refused).toMatch(/failed to start .*already in use/)
    }, 20000)

    it('is stopped when matter.js ends the server later, and a registration is refused', async () => {
      const { manager } = await startMainBridge({ port: await freePort() })
      expect(state()).toBe('ready')

      await closeNode(manager())

      expect(state()).toBe('stopped')
      const refused = await registerLight().then(() => undefined, (error: Error) => error.message)
      expect(refused).toContain('has stopped')
    }, 20000)
  })

  describe('a child bridge', () => {
    it('is ready from the constructor on, before it is on the network and after, and stopped after the shutdown', async () => {
      const { stop, manager } = await startChildBridge({ port: await freePort() })
      expect(probe.states).toEqual({ initialiser: 'starting', constructor: 'ready', didFinishLaunching: 'ready' })

      // not on the network yet, and it takes the accessory now
      expect(isOnline(manager())).toBe(false)
      await registerLight()
      expect(await probe.api!.matter!.getAccessoryState(light().UUID, 'onOff')).toMatchObject({ onOff: false })
      expect(isOnline(manager())).toBe(false)
      expect(state()).toBe('ready')

      await vi.waitFor(() => expect(isOnline(manager())).toBe(true), { timeout: 10000, interval: 50 })
      expect(state()).toBe('ready')

      await stop()
      expect(state()).toBe('stopped')
    }, 20000)

    it('has failed from the constructor on when its port is in use, and another child bridge is not affected', async () => {
      const { port } = await holdPort()

      const { manager } = await startChildBridge({ port })

      expect(probe.states).toEqual({ initialiser: 'starting', constructor: 'failed', didFinishLaunching: 'failed' })
      expect(probe.api!.isMatterEnabled()).toBe(true)
      expect(manager().getMatterStatusInfo()).toEqual({
        commissioned: false,
        deviceCount: 0,
        fabricCount: 0,
        fabrics: [],
        startFailed: true,
      })
      expect(logged()).toContain(`Matter port ${port} is already in use by another application.`)
      const refused = await registerLight().then(() => undefined, (error: Error) => error.message)
      expect(refused).toMatch(/failed to start .*already in use/)

      probe.states = Object.create(null)
      const other = await startChildBridge({ port: await freePort() })
      expect(probe.states).toEqual({ initialiser: 'starting', constructor: 'ready', didFinishLaunching: 'ready' })
      await vi.waitFor(() => expect(isOnline(other.manager())).toBe(true), { timeout: 10000, interval: 50 })
    }, 30000)

    it('keeps its cached accessories when a port that Homebridge chose is in use, and gives them back on the next start', async () => {
      const allocatedPort = await freePort()
      const first = await startChildBridge({}, { allocatedPort })
      await registerLight()
      await first.stop()
      const cacheFile = join(User.matterPath(), first.bridge.username.replaceAll(':', ''), 'accessories.json')
      const cache = readFileSync(cacheFile, 'utf8')
      expect(cache).toContain(light().UUID)

      const { release } = await holdPort(allocatedPort)
      probe.states = Object.create(null)
      const second = await startChildBridge({}, { bridge: first.bridge, allocatedPort })
      expect(probe.states).toEqual({ initialiser: 'starting', constructor: 'failed', didFinishLaunching: 'failed' })
      await second.stop()
      expect(readFileSync(cacheFile, 'utf8')).toBe(cache)

      await release()
      probe.states = Object.create(null)
      await startChildBridge({}, { bridge: first.bridge, allocatedPort })
      expect(probe.states).toMatchObject({ constructor: 'ready', configureMatterAccessory: 'ready' })
    }, 30000)

    it('waits for a port that the last run still holds for a moment, and then starts', async () => {
      const { port, release } = await holdPort()
      setTimeout(release, 1500)

      const { manager } = await startChildBridge({ port })

      expect(probe.states).toEqual({ initialiser: 'starting', constructor: 'ready', didFinishLaunching: 'ready' })
      expect(logged()).toContain(`Matter port ${port} is in use. Waiting up to 5 seconds for it`)
      await vi.waitFor(() => expect(isOnline(manager())).toBe(true), { timeout: 10000, interval: 50 })
    }, 20000)

    // Also shows that the check may count a port as in use when only its IPv4 side is held:
    // the real server does not start then.
    it.each(['udp6', 'udp4'] as const)('goes from ready to failed when the port is taken after the check (%s)', async (type) => {
      const port = await freePort()
      const { manager } = await startChildBridge({ port })
      expect(probe.states).toEqual({ initialiser: 'starting', constructor: 'ready', didFinishLaunching: 'ready' })
      await holdPort(port, type)

      const seen = new Set<MatterServerState>()
      await vi.waitFor(() => {
        seen.add(state())
        expect(manager().getBridgeStartFailure()).toContain('already in use')
      }, { timeout: 10000, interval: 20 })
      seen.add(state())

      expect([...seen]).toEqual(['ready', 'failed'])
      const refused = await registerLight().then(() => undefined, (error: Error) => error.message)
      expect(refused).toContain('failed to start')
    }, 20000)

    it('ends at once, and starts no server, when Homebridge stops while it waits for the port', async () => {
      const { port } = await holdPort()
      const start = vi.spyOn(MatterServer.prototype, 'start')
      void startChildBridge({ port })
      await vi.waitFor(() => expect(logged()).toContain('Waiting up to 5 seconds'), { timeout: 5000 })

      const { fork, started } = forks[0]
      const stoppedAt = Date.now()
      await fork.shutdown()
      // the port is still in use here
      await started

      expect(Date.now() - stoppedAt).toBeLessThan(2000)
      expect(start).not.toHaveBeenCalled()
      expect(state()).toBe('stopped')
      expect(logged()).not.toContain('Failed to initialize')
    }, 20000)

    it.each([
      { enabled: false },
      { enabled: false, externalsOnly: true },
    ])('does not look at the port for matter=%o', async (matter) => {
      const { port } = await holdPort()

      await startChildBridge({ ...matter, port })

      expect(state()).toBe('off')
      expect(logged()).not.toContain('in use')
    })

    it('has failed from the constructor on when its storage can not be used', async () => {
      // a file stands where the folder of the bridge's Matter data has to go
      mkdirSync(User.matterPath(), { recursive: true })
      const next = String(sequence + 1).padStart(2, '0')
      writeFileSync(join(User.matterPath(), `0E0E0E0E0E${next}`), 'not a folder')

      await startChildBridge({ port: await freePort() })

      expect(probe.states).toEqual({ initialiser: 'starting', constructor: 'failed', didFinishLaunching: 'failed' })
    }, 20000)

    it('is stopped when matter.js ends the server later', async () => {
      const { manager } = await startChildBridge({ port: await freePort() })
      await vi.waitFor(() => expect(isOnline(manager())).toBe(true), { timeout: 10000, interval: 50 })

      await closeNode(manager())

      expect(state()).toBe('stopped')
    }, 20000)
  })

  describe.each([
    { name: 'the main bridge', start: startMainBridge },
    { name: 'a child bridge', start: startChildBridge },
  ])('$name, asked all the time by work that the initialiser began', ({ start }) => {
    /** Ask again and again from the initialiser on. Gives each new answer, and calls back at the first 'ready'. */
    function watchState(onReady?: () => void): MatterServerState[] {
      const seen: MatterServerState[] = []
      let watching = true
      stops.push(async () => {
        watching = false
      })
      const look = (): void => {
        if (!watching) {
          return
        }
        if (state() !== seen.at(-1)) {
          seen.push(state())
          if (state() === 'ready') {
            onReady?.()
          }
        }
        setImmediate(look)
      }
      probe.begin = look
      return seen
    }

    it('says ready when a registration works, and not before', async () => {
      let registered: Promise<unknown> | undefined
      const seen = watchState(() => {
        registered = registerLight().then(() => probe.api!.matter!.getAccessoryState(light().UUID, 'onOff'))
      })

      await start({ port: await freePort() })
      await vi.waitFor(() => expect(seen).toHaveLength(2))

      expect(await registered).toMatchObject({ onOff: false })
      expect(seen).toEqual(['starting', 'ready'])
    }, 20000)

    it('never says ready when the port is in use', async () => {
      const seen = watchState()
      const { port } = await holdPort()

      await start({ port })
      await vi.waitFor(() => expect(seen).toHaveLength(2))

      expect(seen).toEqual(['starting', 'failed'])
    }, 20000)
  })

  describe.each([
    { name: 'the main bridge', start: startMainBridge },
    { name: 'a child bridge', start: startChildBridge },
  ])('$name with no Matter server of its own', ({ start }) => {
    it.each([
      { matter: undefined, enabled: false },
      {
        matter: { enabled: false },
        enabled: false,
      },
      {
        matter: { enabled: false, externalsOnly: true },
        enabled: true,
      },
    ])('is off at every moment for matter=$matter', async ({ matter, enabled }) => {
      await start(matter)

      expect(probe.states).toEqual({ initialiser: 'off', constructor: 'off', didFinishLaunching: 'off' })
      expect(state()).toBe('off')
      expect(probe.api!.isMatterEnabled()).toBe(enabled)
    })
  })
})
