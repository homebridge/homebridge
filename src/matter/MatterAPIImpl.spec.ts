import type { HomebridgeAPI } from '../api.js'

import { beforeEach, describe, expect, it, vi } from 'vitest'

// Mock the heavy Matter barrel so importing MatterAPIImpl doesn't pull in
// @matter/* at parse time. Only the symbols MatterAPIImpl touches at module
// load (deviceTypes, for the external-device-type list) need to be present.
vi.mock('./index.js', () => ({
  clusterNames: {},
  clusters: {},
  deviceTypes: {
    RoboticVacuumCleaner: { deviceType: 0x74 },
  },
  MatterStatus: { Busy: class Busy extends Error {} },
  MatterTypes: {},
}))

vi.mock('./SwitchAPI.js', () => ({
  SwitchAPIImpl: class {},
}))

vi.mock('../logger.js', () => {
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

// Import after mocks are registered so the module binds to the mocked symbols.
const { MatterAPIImpl } = await import('./MatterAPIImpl.js')

function makeApi(overrides: Record<string, unknown> = {}): HomebridgeAPI {
  return {
    _matterManager: undefined,
    emit: vi.fn(),
    ...overrides,
  } as unknown as HomebridgeAPI
}

describe('matterAPIImpl.registerPlatformAccessories — guard before the manager is ready (#3944)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('rejects with an actionable error when no Matter manager is attached yet', async () => {
    // Models a plugin calling api.matter.registerPlatformAccessories during its
    // initialiser — isMatterEnabled() is now truthful there, but the manager
    // (which handles these events) is constructed later.
    const impl = new MatterAPIImpl(makeApi({ _matterManager: undefined }))

    await expect(
      impl.registerPlatformAccessories('homebridge-test', 'TestPlatform', [{} as any]),
    ).rejects.toThrow(/before Homebridge has finished launching/)
  })

  it('throws synchronously instead of emitting an unhandled event (no hang, no silent drop)', async () => {
    const api = makeApi({ _matterManager: undefined })
    const impl = new MatterAPIImpl(api)

    await expect(
      impl.registerPlatformAccessories('homebridge-test', 'TestPlatform', [{} as any]),
    ).rejects.toThrow()

    // Critically: it never emitted a register/publish event — previously a
    // bridged event would be dropped and an external one would await a promise
    // that nothing could resolve.
    expect(api.emit).not.toHaveBeenCalled()
  })

  it('proceeds past the guard once the manager is attached and Matter is active', async () => {
    const impl = new MatterAPIImpl(makeApi({
      _matterManager: {
        hasActiveMatter: () => true,
      },
    }))
    // Short-circuit after the guard so the test isolates guard behaviour from
    // full validation/emit machinery.
    vi.spyOn(impl as any, 'validateAccessories').mockReturnValue([])

    await expect(
      impl.registerPlatformAccessories('homebridge-test', 'TestPlatform', [{} as any]),
    ).resolves.toEqual({ failed: [] })
  })

  it('rejects when the manager is attached but Matter is not active on this bridge (#3944)', async () => {
    // The main bridge has no active `bridge.matter`, but api.matter was exposed
    // because a child bridge uses Matter — so _matterManager is set yet attached
    // no listeners. Without this guard the emit would drop (bridged) or hang
    // (external) the call. hasActiveMatter() === false must reject instead.
    const api = makeApi({
      _matterManager: {
        hasActiveMatter: () => false,
      },
    })
    const impl = new MatterAPIImpl(api)

    await expect(
      impl.registerPlatformAccessories('homebridge-test', 'TestPlatform', [{} as any]),
    ).rejects.toThrow(/Matter is not enabled for this bridge/)
    // It must not have emitted anything (no drop, no hang).
    expect(api.emit).not.toHaveBeenCalled()
  })

  it('returns early for zero accessories before reaching the guard', async () => {
    // The empty-list short-circuit runs before the guard, so this must not throw
    // even with no manager attached.
    const impl = new MatterAPIImpl(makeApi({ _matterManager: undefined }))

    await expect(
      impl.registerPlatformAccessories('homebridge-test', 'TestPlatform', []),
    ).resolves.toEqual({ failed: [] })
  })
})

describe('matterAPIImpl update methods — guard before the manager is ready', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('updateAccessoryState rejects when no Matter manager is attached yet', async () => {
    const impl = new MatterAPIImpl(makeApi({ _matterManager: undefined }))
    await expect(
      impl.updateAccessoryState('uuid-1', 'OnOff', { on: true }),
    ).rejects.toThrow(/before Homebridge has finished launching/)
  })

  it('updatePlatformAccessories rejects when no Matter manager is attached yet', async () => {
    const impl = new MatterAPIImpl(makeApi({ _matterManager: undefined }))
    await expect(
      impl.updatePlatformAccessories([
        { UUID: 'uuid-1' } as any,
      ]),
    ).rejects.toThrow(/before Homebridge has finished launching/)
  })

  it('updateAccessoryState emits once the manager is attached and Matter is active', async () => {
    const api = makeApi({
      _matterManager: {
        hasActiveMatter: () => true,
      },
    })
    const impl = new MatterAPIImpl(api)

    await impl.updateAccessoryState('uuid-1', 'OnOff', { on: true })

    expect(api.emit).toHaveBeenCalled()
  })

  it('updateAccessoryState rejects when Matter is not active on this bridge (#3944)', async () => {
    const api = makeApi({
      _matterManager: {
        hasActiveMatter: () => false,
      },
    })
    const impl = new MatterAPIImpl(api)

    await expect(
      impl.updateAccessoryState('uuid-1', 'OnOff', { on: true }),
    ).rejects.toThrow(/Matter is not enabled for this bridge/)
    expect(api.emit).not.toHaveBeenCalled()
  })

  it('updatePlatformAccessories rejects when Matter is not active on this bridge (#3944)', async () => {
    const api = makeApi({
      _matterManager: {
        hasActiveMatter: () => false,
      },
    })
    const impl = new MatterAPIImpl(api)

    await expect(
      impl.updatePlatformAccessories([
        { UUID: 'uuid-1' } as any,
      ]),
    ).rejects.toThrow(/Matter is not enabled for this bridge/)
    expect(api.emit).not.toHaveBeenCalled()
  })
})

describe('matterAPIImpl.unregisterPlatformAccessories — guard before the manager is ready', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('rejects when no Matter manager is attached yet (consistent with the other entry points)', async () => {
    const api = makeApi({ _matterManager: undefined })
    const impl = new MatterAPIImpl(api)

    await expect(
      impl.unregisterPlatformAccessories('homebridge-test', 'TestPlatform', [
        { UUID: 'uuid-1' } as any,
      ]),
    ).rejects.toThrow(/before Homebridge has finished launching/)
    expect(api.emit).not.toHaveBeenCalled()
  })

  it('rejects when the manager is attached but Matter is not active on this bridge', async () => {
    const api = makeApi({
      _matterManager: {
        hasActiveMatter: () => false,
      },
    })
    const impl = new MatterAPIImpl(api)

    await expect(
      impl.unregisterPlatformAccessories('homebridge-test', 'TestPlatform', [
        { UUID: 'uuid-1' } as any,
      ]),
    ).rejects.toThrow(/Matter is not enabled for this bridge/)
    expect(api.emit).not.toHaveBeenCalled()
  })

  it('returns early for zero accessories before reaching the guard', async () => {
    const impl = new MatterAPIImpl(makeApi({ _matterManager: undefined }))

    await expect(
      impl.unregisterPlatformAccessories('homebridge-test', 'TestPlatform', []),
    ).resolves.toBeUndefined()
  })

  it('emits once the manager is attached and Matter is active', async () => {
    const api = makeApi({
      _matterManager: {
        hasActiveMatter: () => true,
        getExternalServer: () => undefined,
      },
    })
    const impl = new MatterAPIImpl(api)

    // A normal (bridged) accessory — deviceType not in the external list.
    await impl.unregisterPlatformAccessories('homebridge-test', 'TestPlatform', [
      { UUID: 'uuid-1', deviceType: 'OnOff' } as any,
    ])

    expect(api.emit).toHaveBeenCalled()
  })
})

describe('matterAPIImpl updates — the promise waits for the bridge', () => {
  /** An api whose listener finishes its work when `finish` is called. */
  function slowBridge() {
    let finish!: () => void
    const work = new Promise<void>((resolve) => {
      finish = resolve
    })
    const api = makeApi({
      _matterManager: {
        hasActiveMatter: () => true,
      },
    })
    ;(api.emit as ReturnType<typeof vi.fn>).mockImplementation((...args: unknown[]) => {
      const track = args.at(-1) as (work: Promise<void>) => void
      track(work)
      return true
    })
    return { api, finish }
  }

  it.each([
    [
      'updateAccessoryState',
      (impl: InstanceType<typeof MatterAPIImpl>) => impl.updateAccessoryState('uuid-1', 'onOff', { onOff: true }),
    ],
    [
      'updatePlatformAccessories',
      (impl: InstanceType<typeof MatterAPIImpl>) => impl.updatePlatformAccessories([
        { UUID: 'uuid-1' } as any,
      ]),
    ],
  ])('%s resolves only when the bridge has done the work', async (_name, call) => {
    const { api, finish } = slowBridge()
    let resolved = false

    const pending = call(new MatterAPIImpl(api)).then(() => {
      resolved = true
    })
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(resolved).toBe(false)

    finish()
    await pending
    expect(resolved).toBe(true)
  })
})

describe('matterAPIImpl.unregisterPlatformAccessories — finds the accessory by its UUID', () => {
  const eventsFor = (api: ReturnType<typeof makeApi>) =>
    (api.emit as ReturnType<typeof vi.fn>).mock.calls.map(call => [
      call[0],
      ...call.slice(1).filter(Array.isArray),
    ])

  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('unregisters a bridged accessory given only its UUID, as the docs say', async () => {
    const api = makeApi({
      _matterManager: {
        hasActiveMatter: () => true,
        getExternalServer: () => undefined,
      },
    })
    const accessory = { UUID: 'uuid-1' } as any

    await new MatterAPIImpl(api).unregisterPlatformAccessories('homebridge-test', 'TestPlatform', [accessory])

    expect(eventsFor(api)).toEqual([
      [
        'unregisterMatterPlatformAccessories',
        [accessory],
      ],
    ])
  })

  it('stops the external server of an accessory whose object has no usable device type', async () => {
    const api = makeApi({
      _matterManager: {
        hasActiveMatter: () => true,
        getExternalServer: (uuid: string) => (uuid === 'vacuum-uuid'
          ? {}
          : undefined),
      },
    })
    // the shape a plugin is given in configureMatterAccessory
    const vacuum = {
      UUID: 'vacuum-uuid',
      displayName: 'Vacuum',
      deviceType: { name: 'RoboticVacuumCleaner' },
    } as any
    const light = { UUID: 'light-uuid' } as any

    await new MatterAPIImpl(api).unregisterPlatformAccessories('homebridge-test', 'TestPlatform', [vacuum, light])

    expect(eventsFor(api)).toEqual([
      [
        'unregisterMatterPlatformAccessories',
        [light],
      ],
      [
        'unregisterExternalMatterAccessories',
        [vacuum],
      ],
    ])
  })
})

describe('matterAPIImpl.status — Matter status errors without a runtime homebridge import (#3966)', () => {
  it('exposes the Matter status error classes', () => {
    const impl = new MatterAPIImpl(makeApi())

    expect(impl.status).toBeDefined()
    expect(impl.status.Busy).toBeDefined()
  })

  it('returns throwable error classes', () => {
    const impl = new MatterAPIImpl(makeApi())

    const error = new impl.status.Busy('Device is processing another command')

    expect(error).toBeInstanceOf(Error)
    expect(() => {
      throw error
    }).toThrow('Device is processing another command')
  })

  it('is available before the Matter manager is attached', () => {
    // Plugins construct handlers at registration time, so the error classes
    // must not depend on the manager being ready.
    const impl = new MatterAPIImpl(makeApi({ _matterManager: undefined }))

    expect(impl.status.Busy).toBeDefined()
  })
})

describe('matterAPIImpl.registerPlatformAccessories — bridged registration before the server is running (#3970)', () => {
  const bridgedAccessory = {
    UUID: 'uuid-1',
    displayName: 'Light',
    deviceType: { deviceType: 0x0100 }, // not RoboticVacuumCleaner → bridged
    manufacturer: 'Acme',
    model: 'X',
    serialNumber: 'S1',
  } as any

  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('rejects and does not emit when the bridge server is still starting', async () => {
    // hasActiveMatter() is true (server constructed) but the node has not started
    // yet — the previously silent-drop window.
    const api = makeApi({
      _matterManager: {
        hasActiveMatter: () => true,
        isBridgeServerStarting: () => true,
        getBridgeStartFailure: () => undefined,
        hasBridgeServerStopped: () => false,
      },
    })
    const impl = new MatterAPIImpl(api)
    vi.spyOn(impl as any, 'validateAccessories').mockReturnValue([bridgedAccessory])

    await expect(
      impl.registerPlatformAccessories('homebridge-test', 'TestPlatform', [bridgedAccessory]),
    ).rejects.toThrow(/still starting/)

    // Must not have emitted a (fire-and-forget) registration the plugin can't see fail.
    expect(api.emit).not.toHaveBeenCalled()
  })

  it('rejects with the true reason when the bridge server failed to start', async () => {
    const api = makeApi({
      _matterManager: {
        hasActiveMatter: () => true,
        isBridgeServerStarting: () => false,
        getBridgeStartFailure: () => 'address already in use',
        hasBridgeServerStopped: () => false,
      },
    })
    const impl = new MatterAPIImpl(api)
    vi.spyOn(impl as any, 'validateAccessories').mockReturnValue([bridgedAccessory])

    const error: Error = await impl.registerPlatformAccessories('homebridge-test', 'TestPlatform', [bridgedAccessory])
      .then(() => new Error('registered'), failure => failure)

    expect(error.message).toMatch(/failed to start \(address already in use\)/)
    expect(error.message).not.toMatch(/still starting|transient/)
    expect(api.emit).not.toHaveBeenCalled()
  })

  it('rejects with the true reason when matter.js shut the bridge server down by itself', async () => {
    const api = makeApi({
      _matterManager: {
        hasActiveMatter: () => true,
        // a server that is not running counts as "starting" too: the stop is checked first
        isBridgeServerStarting: () => true,
        getBridgeStartFailure: () => undefined,
        hasBridgeServerStopped: () => true,
      },
    })
    const impl = new MatterAPIImpl(api)
    vi.spyOn(impl as any, 'validateAccessories').mockReturnValue([bridgedAccessory])

    const error: Error = await impl.registerPlatformAccessories('homebridge-test', 'TestPlatform', [bridgedAccessory])
      .then(() => new Error('registered'), failure => failure)

    expect(error.message).toMatch(/has stopped/)
    expect(error.message).toMatch(/Restart Homebridge/)
    expect(error.message).not.toMatch(/still starting|transient/)
    expect(api.emit).not.toHaveBeenCalled()
  })

  it('emits the registration once the bridge server is running', async () => {
    const api = makeApi({
      _matterManager: {
        hasActiveMatter: () => true,
        isBridgeServerStarting: () => false,
        getBridgeStartFailure: () => undefined,
        hasBridgeServerStopped: () => false,
      },
      emit: vi.fn((...args: unknown[]) => {
        const track = args.at(-1) as (work: Promise<unknown[]>) => void
        track(Promise.resolve([]))
        return true
      }),
    })
    const impl = new MatterAPIImpl(api)
    vi.spyOn(impl as any, 'validateAccessories').mockReturnValue([bridgedAccessory])

    await expect(
      impl.registerPlatformAccessories('homebridge-test', 'TestPlatform', [bridgedAccessory]),
    ).resolves.toEqual({ failed: [] })

    expect(api.emit).toHaveBeenCalled()
  })
})

describe('matterAPIImpl — a cluster name homebridge does not know', () => {
  it('is warned about once, not at every read and update', async () => {
    const { Logger } = await import('../logger.js')
    const warn = vi.mocked(Logger.withPrefix('test')).warn
    warn.mockClear()
    const impl = new MatterAPIImpl(makeApi({
      _matterManager: {
        hasActiveMatter: () => true,
        getExternalServer: () => undefined,
      },
    }))

    // a plugin that polls its devices
    for (let poll = 0; poll < 5; poll++) {
      await impl.getAccessoryState('uuid-1', 'madeUpCluster')
      await impl.updateAccessoryState('uuid-1', 'madeUpCluster', { value: poll })
    }
    await impl.getAccessoryState('uuid-1', 'anotherMadeUpCluster')

    const warnings = warn.mock.calls.map(call => String(call[0])).filter(text => text.includes('Unknown cluster name'))
    expect(warnings).toHaveLength(2)
    expect(warnings[0]).toContain('\'madeUpCluster\'')
    expect(warnings[1]).toContain('\'anotherMadeUpCluster\'')
  })
})
