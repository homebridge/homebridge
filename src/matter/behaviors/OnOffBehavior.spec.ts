import type { BehaviorRegistry } from './BehaviorRegistry.js'

import { beforeEach, describe, expect, it, vi } from 'vitest'

import { setRegistryManager } from './EndpointContext.js'
import { HomebridgeOnOffServer } from './OnOffBehavior.js'
import { RegistryManager } from './RegistryManager.js'

describe('homebridgeOnOffServer', () => {
  let mockRegistry: BehaviorRegistry
  let behavior: HomebridgeOnOffServer
  let mockEndpoint: any
  let mockState: { onOff: boolean }
  const testEndpointId = 'test-endpoint-123'

  beforeEach(() => {
    // Create mock registry
    mockRegistry = {
      executeHandler: vi.fn().mockResolvedValue(true),
      // the plugin registered every handler, toggle included
      getHandler: vi.fn(() => vi.fn()),
      syncStateToCache: vi.fn(),
    } as any

    // Create mock state
    mockState = { onOff: false }

    // Create mock endpoint
    mockEndpoint = {
      id: testEndpointId,
    }

    // Register the endpoint with RegistryManager
    const registryManager = new RegistryManager()
    setRegistryManager(mockEndpoint, registryManager)
    registryManager.registerEndpoint(testEndpointId, mockRegistry)

    // Create behavior instance with mocked properties
    behavior = Object.create(HomebridgeOnOffServer.prototype)
    Object.defineProperty(behavior, 'endpoint', {
      get: () => mockEndpoint,
      configurable: true,
    })
    // The transaction of the command, which marks an on/off a level handler
    // already did. Taking the state lock does nothing here.
    Object.defineProperty(behavior, 'context', {
      value: {
        transaction: {
          addResources: async () => {},
          begin: async () => {},
        },
      },
    })
    Object.defineProperty(behavior, 'state', {
      get: () => mockState,
      set: (value) => {
        mockState = value
      },
      configurable: true,
    })

    // Mock super methods to prevent actual execution
    vi.spyOn(Object.getPrototypeOf(HomebridgeOnOffServer.prototype), 'on').mockImplementation(() => {
      mockState.onOff = true
    })
    vi.spyOn(Object.getPrototypeOf(HomebridgeOnOffServer.prototype), 'off').mockImplementation(() => {
      mockState.onOff = false
    })
    vi.spyOn(Object.getPrototypeOf(HomebridgeOnOffServer.prototype), 'toggle').mockImplementation(() => {
      mockState.onOff = !mockState.onOff
    })
  })

  describe('on', () => {
    it('should execute handler for on command', async () => {
      await behavior.on()

      expect(mockRegistry.executeHandler).toHaveBeenCalledWith('test-endpoint-123', 'onOff', 'on')
    })

    it('should sync onOff:true to cache', async () => {
      await behavior.on()

      expect(mockRegistry.syncStateToCache).toHaveBeenCalledWith(
        'test-endpoint-123',
        'onOff',
        { onOff: true },
      )
    })

    it('should propagate handler execution errors', async () => {
      mockRegistry.executeHandler = vi.fn().mockRejectedValue(new Error('Handler failed'))

      // Should throw/reject when handler fails
      await expect(behavior.on()).rejects.toThrow('Handler failed')
    })

    it('should not sync state if handler fails', async () => {
      mockRegistry.executeHandler = vi.fn().mockRejectedValue(new Error('Handler failed'))

      try {
        await behavior.on()
      } catch {
        // Expected to throw
      }

      // State should NOT be synced when handler fails
      expect(mockRegistry.syncStateToCache).not.toHaveBeenCalled()
    })
  })

  describe('off', () => {
    it('should execute handler for off command', async () => {
      await behavior.off()

      expect(mockRegistry.executeHandler).toHaveBeenCalledWith('test-endpoint-123', 'onOff', 'off')
    })

    it('should sync onOff:false to cache', async () => {
      await behavior.off()

      expect(mockRegistry.syncStateToCache).toHaveBeenCalledWith(
        'test-endpoint-123',
        'onOff',
        { onOff: false },
      )
    })

    it('should propagate handler execution errors', async () => {
      mockRegistry.executeHandler = vi.fn().mockRejectedValue(new Error('Handler failed'))

      // Should throw/reject when handler fails
      await expect(behavior.off()).rejects.toThrow('Handler failed')
    })

    it('should not sync state if handler fails', async () => {
      mockRegistry.executeHandler = vi.fn().mockRejectedValue(new Error('Handler failed'))

      try {
        await behavior.off()
      } catch {
        // Expected to throw
      }

      // State should NOT be synced when handler fails
      expect(mockRegistry.syncStateToCache).not.toHaveBeenCalled()
    })
  })

  describe('toggle', () => {
    it('should execute handler for toggle command', async () => {
      await behavior.toggle()

      expect(mockRegistry.executeHandler).toHaveBeenCalledWith('test-endpoint-123', 'onOff', 'toggle')
    })

    it('should sync toggled state (false -> true) to cache', async () => {
      mockState.onOff = false

      await behavior.toggle()

      expect(mockRegistry.syncStateToCache).toHaveBeenCalledWith(
        'test-endpoint-123',
        'onOff',
        { onOff: true },
      )
    })

    it('should sync toggled state (true -> false) to cache', async () => {
      mockState.onOff = true

      await behavior.toggle()

      expect(mockRegistry.syncStateToCache).toHaveBeenCalledWith(
        'test-endpoint-123',
        'onOff',
        { onOff: false },
      )
    })

    it('should handle undefined initial state', async () => {
      mockState.onOff = undefined as any

      await behavior.toggle()

      // undefined -> true (! undefined = true)
      expect(mockRegistry.syncStateToCache).toHaveBeenCalledWith(
        'test-endpoint-123',
        'onOff',
        { onOff: true },
      )
    })

    it('should propagate handler execution errors', async () => {
      mockRegistry.executeHandler = vi.fn().mockRejectedValue(new Error('Handler failed'))

      // Should throw/reject when handler fails
      await expect(behavior.toggle()).rejects.toThrow('Handler failed')
    })
  })

  /**
   * #3993: a brightness command can turn a light on or off through the
   * LevelControl cluster's coupling, which matter.js applies to this cluster
   * directly - no command handler here runs. Reporting from the cluster's own
   * change event is what keeps the cache (and so the UI) truthful, whatever
   * caused the change.
   */
  describe('reporting changes this cluster did not command', () => {
    let onOffChanged: (value: boolean) => void

    beforeEach(() => {
      const onOffChangedEvent = Symbol('onOff$Changed')
      Object.defineProperty(behavior, 'events', {
        get: () => ({ onOff$Changed: onOffChangedEvent }),
        configurable: true,
      })
      // capture what initialize() subscribes, so the change can be replayed
      Object.defineProperty(behavior, 'reactTo', {
        value: (event: symbol, handler: (value: boolean) => void) => {
          if (event === onOffChangedEvent) {
            onOffChanged = handler.bind(behavior)
          }
        },
        configurable: true,
      })
      vi.spyOn(Object.getPrototypeOf(HomebridgeOnOffServer.prototype), 'initialize').mockReturnValue(undefined)

      behavior.initialize()
    })

    it('subscribes to its own state changes on initialize', () => {
      expect(onOffChanged).toBeTypeOf('function')
    })

    it.each([true, false])('syncs a coupled change to %s into the cache', (value) => {
      onOffChanged(value)

      expect(mockRegistry.syncStateToCache).toHaveBeenCalledWith(
        testEndpointId,
        'onOff',
        { onOff: value },
      )
    })
  })
})
