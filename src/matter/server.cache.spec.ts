import type { ServerNode } from '@matter/main'

import type { SerializedMatterAccessory } from './accessoryCache.js'
import type { MatterAccessory } from './types.js'

import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'

import { BasicInformationServer } from '@matter/main/behaviors'
import { FabricManager as MatterFabricManager, TestFabric } from '@matter/protocol'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { Logger } from '../logger.js'
import { User } from '../user.js'
import { sanitizeUniqueId } from './configValidator.js'
import { MatterServer } from './server.js'
import { deviceTypes } from './types.js'

/**
 * The accessory cache of real matter.js bridges. The nodes are built but never
 * put on the network (deferOnline), with their storage in a temporary folder.
 */
describe('matterServer accessory cache on real matter.js nodes', () => {
  let storageRoot: string
  let matterPath: string
  const servers: MatterServer[] = []

  // User.setStoragePath() can be called once only, so all tests share one root.
  beforeAll(() => {
    storageRoot = mkdtempSync(join(tmpdir(), 'hb-matter-cache-'))
    matterPath = join(storageRoot, 'matter')
    User.setStoragePath(storageRoot)
  })

  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
  })

  afterEach(async () => {
    await Promise.allSettled(servers.splice(0).map(server => server.stop()))
    vi.restoreAllMocks()
  })

  afterAll(() => {
    rmSync(storageRoot, { recursive: true, force: true })
  })

  function bridgeServer(uniqueId: string, port: number): MatterServer {
    const server = new MatterServer({
      port,
      uniqueId,
      storagePath: matterPath,
      displayName: uniqueId,
      // built, but not put on the network
      deferOnline: true,
    })
    servers.push(server)
    return server
  }

  const light = (uuid: string, extra: Partial<MatterAccessory> = {}): MatterAccessory => ({
    UUID: uuid,
    displayName: `Light ${uuid}`,
    deviceType: deviceTypes.OnOffLight,
    serialNumber: 'S',
    manufacturer: 'Test',
    model: 'Test',
    context: {},
    clusters: {
      onOff: { onOff: false },
    },
    ...extra,
  })

  // The server keeps a bridge's files under its id as the server tidies it (upper case). A
  // file system that tells upper and lower case apart, as on Linux, needs that exact name
  const storedId = (uniqueId: string): string => sanitizeUniqueId(uniqueId).value
  const bridgeFolder = (uniqueId: string): string => join(matterPath, storedId(uniqueId))
  const cacheFile = (uniqueId: string): string => join(bridgeFolder(uniqueId), 'accessories.json')
  const cachedEntries = (uniqueId: string): SerializedMatterAccessory[] => JSON.parse(readFileSync(cacheFile(uniqueId), 'utf-8'))
  const cachedUuids = (uniqueId: string): string[] => cachedEntries(uniqueId).map(entry => entry.uuid).sort()

  /** Register on a bridge, and stop it once the cache file is written. */
  async function sessionWith(uniqueId: string, port: number, accessories: MatterAccessory[]): Promise<void> {
    const server = bridgeServer(uniqueId, port)
    await server.start()
    await server.registerPlatformAccessories('homebridge-test', 'Test', accessories)
    await server.stop()
    expect(existsSync(cacheFile(uniqueId))).toBe(true)
  }

  it('writes down which process holds the storage lock of a bridge that has started', async () => {
    const server = bridgeServer('cache-owner-bridge', 5609)
    await server.start()

    const record = JSON.parse(readFileSync(join(bridgeFolder('cache-owner-bridge'), `${storedId('cache-owner-bridge')}.lock-owner.json`), 'utf-8'))
    expect(record.pid).toBe(process.pid)
    expect(record.identity).toMatch(/^(linux|ps):./)
  }, 30000)

  // Windows has no such file modes
  describe.skipIf(process.platform === 'win32')('who can read the files of a bridge', () => {
    const mode = (path: string) => statSync(path).mode & 0o777

    it('lets only the user that runs Homebridge into the folder of a new bridge, and read its cache', async () => {
      await sessionWith('cache-private-bridge', 5610, [
        light('private-1', {
          context: { token: 'secret' },
        }),
      ])

      // the folder holds the keys of the pairings and the pairing code too
      expect(mode(bridgeFolder('cache-private-bridge'))).toBe(0o700)
      expect(mode(cacheFile('cache-private-bridge'))).toBe(0o600)
    }, 30000)

    it('takes the access of other users away from a folder and a cache that an older version made', async () => {
      mkdirSync(bridgeFolder('cache-older-bridge'), { recursive: true })
      chmodSync(bridgeFolder('cache-older-bridge'), 0o755)
      writeFileSync(cacheFile('cache-older-bridge'), '[]')
      chmodSync(cacheFile('cache-older-bridge'), 0o644)

      await sessionWith('cache-older-bridge', 5611, [
        light('older-1'),
      ])

      expect(mode(bridgeFolder('cache-older-bridge'))).toBe(0o700)
      expect(mode(cacheFile('cache-older-bridge'))).toBe(0o600)
      expect(cachedUuids('cache-older-bridge')).toEqual(['older-1'])
    }, 30000)
  })

  it('writes the removal of the last accessory when the bridge stops straight after it', async () => {
    await sessionWith('cache-last-bridge', 5600, [
      light('last-1'),
    ])
    expect(cachedUuids('cache-last-bridge')).toEqual(['last-1'])

    const server = bridgeServer('cache-last-bridge', 5600)
    await server.start()
    await server.unregisterAccessory('last-1')
    // the cache is written two seconds after a change: stop before that
    await server.stop()

    expect(cachedUuids('cache-last-bridge')).toEqual([])
  }, 30000)

  it('saves the other accessories when one has a context that can not be written as json', async () => {
    await sessionWith('cache-bigint-bridge', 5601, [
      light('bigint-1'),
      light('bigint-2', {
        context: { room: 'hall' },
      }),
    ])

    const server = bridgeServer('cache-bigint-bridge', 5601)
    await server.start()
    await server.registerPlatformAccessories('homebridge-test', 'Test', [
      light('bigint-1', { displayName: 'Renamed' }),
      // a bigint, for an energy counter say: JSON has no way to write one
      light('bigint-2', {
        context: { counter: 10n },
      }),
      light('bigint-3'),
    ])
    await server.stop()

    const entries = cachedEntries('cache-bigint-bridge')
    expect(entries.map(entry => entry.uuid).sort()).toEqual(['bigint-1', 'bigint-2', 'bigint-3'])
    expect(entries.find(entry => entry.uuid === 'bigint-1')?.displayName).toBe('Renamed')
    // the entry of the last good save is kept for the one that can not be written
    expect(entries.find(entry => entry.uuid === 'bigint-2')?.context).toEqual({ room: 'hall' })
  }, 30000)

  it('keeps saving when a value that can not be written is put in a context that was saved before', async () => {
    // the plugin keeps its context object, and adds to it as it runs
    const context: Record<string, unknown> = { room: 'hall' }
    const server = bridgeServer('cache-late-bridge', 5607)
    await server.start()
    await server.registerPlatformAccessories('homebridge-test', 'Test', [
      light('late-1', { context }),
      light('late-2'),
    ])
    const internals = server as unknown as { accessoryCache: { save: (accessories: unknown) => Promise<void> }, accessories: unknown }
    await internals.accessoryCache.save(internals.accessories)
    expect(cachedUuids('cache-late-bridge')).toEqual(['late-1', 'late-2'])

    context.counter = 10n
    await server.registerPlatformAccessories('homebridge-test', 'Test', [
      light('late-3'),
    ])
    await server.stop()

    const entries = cachedEntries('cache-late-bridge')
    expect(entries.map(entry => entry.uuid).sort()).toEqual(['late-1', 'late-2', 'late-3'])
    expect(entries.find(entry => entry.uuid === 'late-1')?.context).toEqual({ room: 'hall' })
  }, 30000)

  it('keeps a damaged cache file under another name, and starts with no cached accessories', async () => {
    const damaged = '[{ "uuid": "damaged-1", "context": { "token": "kept" }'
    mkdirSync(bridgeFolder('cache-damaged-bridge'), { recursive: true })
    writeFileSync(cacheFile('cache-damaged-bridge'), damaged)
    vi.spyOn(Logger.withPrefix('Matter/Accessories'), 'error').mockImplementation(() => {})
    vi.spyOn(Logger.withPrefix('Matter/Accessories'), 'warn').mockImplementation(() => {})

    const server = bridgeServer('cache-damaged-bridge', 5613)
    await server.start()
    expect(server.getAccessories()).toEqual([])
    await server.registerPlatformAccessories('homebridge-test', 'Test', [
      light('damaged-new'),
    ])
    await server.stop()

    // what the file held is still there, for the user to look at or to repair
    const setAside = readdirSync(bridgeFolder('cache-damaged-bridge')).filter(name => name.startsWith('accessories.json.corrupt-'))
    expect(setAside).toHaveLength(1)
    expect(readFileSync(join(bridgeFolder('cache-damaged-bridge'), setAside[0]), 'utf-8')).toBe(damaged)
    // and the new cache is a good one
    expect(cachedUuids('cache-damaged-bridge')).toEqual(['damaged-new'])
  }, 30000)

  describe('a cached accessory that can not be rebuilt at start', () => {
    const entry = (uuid: string, deviceTypeName: string): SerializedMatterAccessory => ({
      plugin: 'homebridge-test',
      platform: 'Test',
      uuid,
      displayName: `Cached ${uuid}`,
      deviceType: { name: deviceTypeName },
      serialNumber: 'S',
      manufacturer: 'Test',
      model: 'Test',
      context: { token: 'kept' },
      clusters: {
        onOff: { onOff: true },
      },
    })

    function writeCache(uniqueId: string): void {
      mkdirSync(bridgeFolder(uniqueId), { recursive: true })
      writeFileSync(cacheFile(uniqueId), JSON.stringify([
        entry('rebuild-good', 'OnOffLight'),
        // a device type this version of Homebridge does not know
        entry('rebuild-unknown', 'DeviceTypeFromTheFuture'),
      ]))
    }

    it('keeps its cache entry through the saves of that run', async () => {
      writeCache('cache-rebuild-bridge')
      const server = bridgeServer('cache-rebuild-bridge', 5602)
      await server.start()
      expect(server.getAccessories().map(accessory => accessory.UUID)).toEqual(['rebuild-good'])

      await server.registerPlatformAccessories('homebridge-test', 'Test', [
        light('rebuild-new'),
      ])
      await server.stop()

      expect(cachedUuids('cache-rebuild-bridge')).toEqual(['rebuild-good', 'rebuild-new', 'rebuild-unknown'])
      expect(cachedEntries('cache-rebuild-bridge').find(cached => cached.uuid === 'rebuild-unknown')).toEqual(entry('rebuild-unknown', 'DeviceTypeFromTheFuture'))
    }, 30000)

    it('keeps its cache entry when the plugin puts a value that can not be written in the context it was given', async () => {
      writeCache('cache-rebuild-context-bridge')
      const server = bridgeServer('cache-rebuild-context-bridge', 5608)
      await server.start()

      // registered again with no context of its own: it is given the cached one
      const again = light('rebuild-unknown', { context: undefined })
      await server.registerPlatformAccessories('homebridge-test', 'Test', [again])
      expect(again.context).toEqual({ token: 'kept' })
      again.context!.counter = 10n
      await server.registerPlatformAccessories('homebridge-test', 'Test', [
        light('rebuild-new'),
      ])
      await server.stop()

      expect(cachedUuids('cache-rebuild-context-bridge')).toEqual(['rebuild-good', 'rebuild-new', 'rebuild-unknown'])
      expect(cachedEntries('cache-rebuild-context-bridge').find(cached => cached.uuid === 'rebuild-unknown')?.context).toEqual({ token: 'kept' })
    }, 30000)

    it('drops its cache entry when the accessory is unregistered', async () => {
      writeCache('cache-rebuild-drop-bridge')
      const server = bridgeServer('cache-rebuild-drop-bridge', 5603)
      await server.start()

      // what the orphan clean-up does for an accessory whose plugin is gone
      await server.unregisterAccessory('rebuild-unknown')
      await server.stop()

      expect(cachedUuids('cache-rebuild-drop-bridge')).toEqual(['rebuild-good'])
    }, 30000)
  })

  describe('what matter.js stored for an accessory', () => {
    // matter.js keeps one file per stored value, named after the endpoint's id
    const storedFor = (uniqueId: string, uuid: string): string[] => readdirSync(join(bridgeFolder(uniqueId), storedId(uniqueId)))
      .filter(name => name.includes(`.parts.${uuid}.`))

    it('is erased when the accessory is unregistered', async () => {
      const server = bridgeServer('stored-erase-bridge', 5604)
      await server.start()
      await server.registerPlatformAccessories('homebridge-test', 'Test', [
        light('stored-gone'),
        light('stored-stays'),
      ])
      expect(storedFor('stored-erase-bridge', 'stored-gone')).not.toEqual([])

      await server.unregisterPlatformAccessories('homebridge-test', 'Test', [
        light('stored-gone'),
      ])

      expect(storedFor('stored-erase-bridge', 'stored-gone')).toEqual([])
      expect(storedFor('stored-erase-bridge', 'stored-stays')).not.toEqual([])
      expect(server.getAccessories().map(accessory => accessory.UUID)).toEqual(['stored-stays'])
    }, 30000)

    it('is kept, with the same identity, when a restored accessory comes back with a new structure', async () => {
      await sessionWith('stored-keep-bridge', 5605, [
        light('stored-changes'),
      ])
      const uniqueIdFile = join(bridgeFolder('stored-keep-bridge'), storedId('stored-keep-bridge'), 'root.parts.homebridge-aggregator.parts.stored-changes.bridgedDeviceBasicInformation.uniqueId')
      const before = readFileSync(uniqueIdFile, 'utf-8')

      const server = bridgeServer('stored-keep-bridge', 5605)
      await server.start()
      // the same accessory, now a dimmable light: it is taken off and built again
      await server.registerPlatformAccessories('homebridge-test', 'Test', [
        light('stored-changes', {
          deviceType: deviceTypes.DimmableLight,
          clusters: {
            onOff: { onOff: false },
            levelControl: { currentLevel: 100 },
          },
        }),
      ])

      expect(readFileSync(uniqueIdFile, 'utf-8')).toBe(before)
    }, 30000)
  })

  it('does not tell a paired controller that the structure changed when the accessories of the last run come back at a restart', async () => {
    const nodeOf = (server: MatterServer) => (server as unknown as { serverNode: ServerNode }).serverNode
    const first = bridgeServer('restart-version-bridge', 5612)
    await first.start()
    // paired with a matter.js test controller: only a paired bridge has anyone to tell
    await TestFabric({
      fabrics: nodeOf(first).env.get(MatterFabricManager),
    })
    await first.registerPlatformAccessories('homebridge-test', 'Test', [
      light('version-1'),
      light('version-2'),
      light('version-3'),
    ])
    const versionAtStop = nodeOf(first).state.basicInformation.configurationVersion
    await first.stop()
    expect(cachedUuids('restart-version-bridge')).toEqual(['version-1', 'version-2', 'version-3'])

    const second = bridgeServer('restart-version-bridge', 5612)
    await second.start()

    // the three accessories are back, on the endpoints they had: nothing changed for a controller
    expect(second.isCommissioned()).toBe(true)
    expect(second.getAccessories().map(accessory => accessory.UUID).sort()).toEqual(['version-1', 'version-2', 'version-3'])
    expect(nodeOf(second).state.basicInformation.configurationVersion).toBe(versionAtStop)

    // an accessory that is new is still a change of structure
    await second.registerPlatformAccessories('homebridge-test', 'Test', [
      light('version-4'),
    ])
    expect(nodeOf(second).state.basicInformation.configurationVersion).toBe(versionAtStop + 1)
  }, 30000)

  it('tells a paired controller about a new accessory while another write holds the bridge\'s lock', async () => {
    const server = bridgeServer('notify-lock-bridge', 5606)
    await server.start()
    const node = (server as unknown as { serverNode: ServerNode }).serverNode
    // paired with a matter.js test controller: only a paired bridge has anyone to tell
    await TestFabric({
      fabrics: node.env.get(MatterFabricManager),
    })
    const versionBefore = node.state.basicInformation.configurationVersion

    // Something else is writing the bridge's basic information, and takes a
    // second over it. A controller that is subscribing again does this.
    let release = (): void => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    let lockTaken = (): void => {}
    const taken = new Promise<void>((resolve) => {
      lockTaken = resolve
    })
    const otherWrite = node.act(async (agent) => {
      const basicInformation = agent.get(BasicInformationServer)
      await agent.context.transaction.addResources(basicInformation)
      await agent.context.transaction.begin()
      lockTaken()
      await held
    })
    await taken
    setTimeout(release, 1000)

    await server.registerPlatformAccessories('homebridge-test', 'Test', [
      light('notify-1'),
    ])
    await otherWrite

    // the change of structure is signalled by a higher configuration version
    expect(node.state.basicInformation.configurationVersion).toBe(versionBefore + 1)
  }, 30000)
})
