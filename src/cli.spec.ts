import process from 'node:process'
import { format } from 'node:util'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// We intercept Server construction so cli() doesn't actually start a Homebridge
// instance — only the signal-handler wiring is under test.
const serverOptions: unknown[] = []
// The servers cli() made, and how the start of the next one ends (set by a test).
const servers: Array<{ start: ReturnType<typeof vi.fn>, teardown: ReturnType<typeof vi.fn> }> = []
let startOfNextServer: () => Promise<void> = async () => {}

vi.mock('./server.js', () => ({
  Server: class FakeServer {
    constructor(options: unknown) {
      serverOptions.push(options)
      servers.push(this)
    }

    start = vi.fn(() => startOfNextServer())
    teardown = vi.fn().mockResolvedValue(undefined)
  },
}))

// Avoid spinning up the real HAP storage init.
vi.mock('@homebridge/hap-nodejs', () => ({
  HAPStorage: {
    setCustomStoragePath: vi.fn(),
  },
}))

vi.mock('./logger.js', () => ({
  Logger: {
    internal: {
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    },
    setTimestampEnabled: vi.fn(),
    setDebugEnabled: vi.fn(),
    forceColor: vi.fn(),
  },
}))

vi.mock('./user.js', () => ({
  User: {
    setStoragePath: vi.fn(),
    persistPath: vi.fn().mockReturnValue('/tmp/persist'),
  },
}))

vi.mock('./version.js', () => ({
  default: () => '2.0.0',
  getRequiredNodeVersion: () => '^22 || ^24',
}))

describe('cli', () => {
  let processOnSpy: any
  let setTimeoutSpy: any
  let signalHandlers: Record<string, (signal: string, signalNum: number) => void>
  let fakeTimer: { unref: ReturnType<typeof vi.fn> }
  let uncaughtException: (error: unknown) => void
  let killSpy: any

  beforeEach(() => {
    signalHandlers = {}
    processOnSpy = vi.spyOn(process, 'on').mockImplementation((event: any, handler: any) => {
      if (event === 'SIGINT' || event === 'SIGTERM') {
        signalHandlers[event] = handler
      }
      if (event === 'uncaughtException') {
        uncaughtException = handler
      }
      return process
    })
    killSpy = vi.spyOn(process, 'kill').mockImplementation(() => true)

    fakeTimer = {
      unref: vi.fn(),
    }
    setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout').mockImplementation(() => fakeTimer as any)
  })

  afterEach(() => {
    processOnSpy.mockRestore()
    setTimeoutSpy.mockRestore()
    killSpy.mockRestore()
    process.exitCode = undefined
    startOfNextServer = async () => {}
  })

  it('schedules a 5s force-exit fallback and unref()s it on signal', async () => {
    const { default: cli } = await import('./cli.js')
    cli()

    // Drive the SIGTERM handler the cli registered.
    expect(typeof signalHandlers.SIGTERM).toBe('function')
    signalHandlers.SIGTERM('SIGTERM', 15)

    // The fallback setTimeout should be 5000 ms.
    const fiveSecondCall = setTimeoutSpy.mock.calls.find(([, ms]: any[]) => ms === 5000)
    expect(fiveSecondCall).toBeDefined()
    // And it must be unref'd — without this, the process waits the full 5s
    // before exiting even when teardown finishes promptly.
    expect(fakeTimer.unref).toHaveBeenCalled()
  })

  it('debounces a second signal so the timer is only scheduled once', async () => {
    const { default: cli } = await import('./cli.js')
    cli()

    signalHandlers.SIGTERM('SIGTERM', 15)
    signalHandlers.SIGINT('SIGINT', 2)

    // The second signal should hit the `shuttingDown` early-return and not
    // schedule another 5000ms force-exit timer.
    const fiveSecondCalls = setTimeoutSpy.mock.calls.filter(([, ms]: any[]) => ms === 5000)
    expect(fiveSecondCalls).toHaveLength(1)
  })

  describe('the options', () => {
    const originalArgv = process.argv

    afterEach(() => {
      process.argv = originalArgv
    })

    async function run(...argv: string[]): Promise<{ options: any, Logger: any, User: any, HAPStorage: any }> {
      const { Logger } = await import('./logger.js')
      const { User } = await import('./user.js')
      const { HAPStorage } = await import('@homebridge/hap-nodejs')
      for (const mock of [
        Logger.setTimestampEnabled,
        Logger.setDebugEnabled,
        Logger.forceColor,
        User.setStoragePath,
        HAPStorage.setCustomStoragePath,
        Logger.internal.info,
      ]) {
        vi.mocked(mock).mockClear()
      }
      serverOptions.length = 0
      const { default: cli } = await import('./cli.js')
      process.argv = ['node', 'homebridge', ...argv]
      cli()
      return {
        options: serverOptions[0],
        Logger,
        User,
        HAPStorage,
      }
    }

    it('starts the server with everything off when no option is given', async () => {
      const { options, Logger, User, HAPStorage } = await run()

      expect(options).toEqual({
        keepOrphanedCachedAccessories: false,
        insecureAccess: false,
        hideQRCode: false,
        customPluginPath: undefined,
        noLogTimestamps: false,
        debugModeEnabled: false,
        forceColourLogging: false,
        customStoragePath: undefined,
        strictPluginResolution: false,
      })
      expect(Logger.setTimestampEnabled).not.toHaveBeenCalled()
      expect(Logger.setDebugEnabled).not.toHaveBeenCalled()
      expect(Logger.forceColor).not.toHaveBeenCalled()
      expect(User.setStoragePath).not.toHaveBeenCalled()
      // HAP-NodeJS keeps its data in the persist folder of the storage path
      expect(HAPStorage.setCustomStoragePath).toHaveBeenCalledExactlyOnceWith('/tmp/persist')
    })

    it.each([
      { flag: '-D', long: '--debug', option: 'debugModeEnabled' },
      { flag: '-I', long: '--insecure', option: 'insecureAccess' },
      { flag: '-Q', long: '--no-qrcode', option: 'hideQRCode' },
      { flag: '-K', long: '--keep-orphans', option: 'keepOrphanedCachedAccessories' },
      { flag: '-T', long: '--no-timestamp', option: 'noLogTimestamps' },
      { flag: '-C', long: '--color', option: 'forceColourLogging' },
      { flag: '--strict-plugin-resolution', long: '--strict-plugin-resolution', option: 'strictPluginResolution' },
    ])('$flag switches $option on, and nothing else', async ({ flag, long, option }) => {
      for (const argument of [flag, long]) {
        const { options } = await run(argument)

        const switchedOn = Object.keys(options).filter(key => options[key] === true)
        expect(switchedOn).toEqual([option])
      }
    })

    it('says at the start that insecure mode is on, and only then', async () => {
      const insecure = (Logger: { internal: { info: unknown } }) => vi.mocked(Logger.internal.info as (...args: unknown[]) => void).mock.calls.filter(([text]) => String(text).startsWith('Insecure mode (-I) is on: any device on your network can read and control your accessories without pairing.'))

      expect(insecure((await run('-I')).Logger)).toHaveLength(1)
      expect(insecure((await run('-D')).Logger)).toHaveLength(0)
    })

    it('says in the help what insecure mode allows', async () => {
      const write = vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
      const exit = vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
        throw new Error(`process.exit(${code})`)
      }) as never)
      try {
        await expect(run('--help')).rejects.toThrow('process.exit(0)')

        // a long description is printed over several lines
        const help = write.mock.calls.map(([text]) => String(text)).join('').replace(/\s+/g, ' ')
        expect(help).toContain('-I, --insecure')
        expect(help).toContain('let any device on the network read and control accessories without pairing')
        expect(help).not.toContain('hacking')
      } finally {
        write.mockRestore()
        exit.mockRestore()
      }
    })

    it('applies the logging options to the logger', async () => {
      const { Logger } = await run('-D', '-T', '-C')

      expect(Logger.setDebugEnabled).toHaveBeenCalledExactlyOnceWith(true)
      expect(Logger.setTimestampEnabled).toHaveBeenCalledExactlyOnceWith(false)
      expect(Logger.forceColor).toHaveBeenCalledOnce()
    })

    it('takes combined short flags', async () => {
      const { options } = await run('-DIQ')

      expect(options).toMatchObject({
        debugModeEnabled: true,
        insecureAccess: true,
        hideQRCode: true,
        keepOrphanedCachedAccessories: false,
      })
    })

    it('passes the plugin path and the storage path on', async () => {
      const { options, User } = await run('-P', '/plugins', '--user-storage-path=/storage')

      expect(options).toMatchObject({ customPluginPath: '/plugins', customStoragePath: '/storage' })
      expect(User.setStoragePath).toHaveBeenCalledExactlyOnceWith('/storage')
    })
  })

  describe('the Node.js version check', () => {
    afterEach(() => {
      vi.doUnmock('./version.js')
      vi.resetModules()
    })

    async function warningsFor(requiredNodeVersion: string | undefined): Promise<string[]> {
      vi.resetModules()
      vi.doMock('./version.js', () => ({
        default: () => '2.0.0',
        getRequiredNodeVersion: () => requiredNodeVersion,
      }))
      await import('./cli.js')
      const { Logger } = await import('./logger.js')
      return vi.mocked(Logger.internal.warn).mock.calls.map(call => String(call[0]))
    }

    it('warns when the running Node.js is not a version Homebridge supports', async () => {
      const warnings = await warningsFor('^1.0.0')

      expect(warnings).toHaveLength(1)
      expect(warnings[0]).toContain(`Homebridge requires a Node.js version of ^1.0.0 which does not satisfy the current Node.js version of ${process.version}`)
    })

    it('says nothing when the running Node.js is supported, or when no version is required', async () => {
      expect(await warningsFor(`^${process.versions.node}`)).toEqual([])
      expect(await warningsFor(undefined)).toEqual([])
    })
  })

  describe('the path options', () => {
    const originalArgv = process.argv
    let exitSpy: any
    let stderrSpy: any

    beforeEach(() => {
      exitSpy = vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
        throw new Error(`process.exit(${code})`)
      }) as any)
      stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    })

    afterEach(() => {
      process.argv = originalArgv
      exitSpy.mockRestore()
      stderrSpy.mockRestore()
    })

    it.each([
      {
        argv: ['-U'],
        option: '-U, --user-storage-path <path>',
      },
      {
        argv: ['-P'],
        option: '-P, --plugin-path <path>',
      },
      {
        argv: ['-P', '/plugins', '-U'],
        option: '-U, --user-storage-path <path>',
      },
    ])('stops with an error when $argv has no path', async ({ argv, option }) => {
      const { User } = await import('./user.js')
      vi.mocked(User.persistPath).mockClear()
      const { default: cli } = await import('./cli.js')
      process.argv = ['node', 'homebridge', ...argv]

      expect(() => cli()).toThrow('process.exit(1)')

      const written = stderrSpy.mock.calls.flat().join('')
      expect(written).toContain(`error: option '${option}' argument missing`)
      // Homebridge did not carry on with the default storage folder
      expect(User.persistPath).not.toHaveBeenCalled()
    })

    it.each([
      ['-U', '-I'],
      ['-P', '-D'],
      ['--user-storage-path', '--insecure'],
    ])('stops with an error when %s is followed by the option %s in place of a path', async (option, next) => {
      const { User } = await import('./user.js')
      vi.mocked(User.setStoragePath).mockClear()
      vi.mocked(User.persistPath).mockClear()
      const { default: cli } = await import('./cli.js')
      process.argv = ['node', 'homebridge', option, next]

      expect(() => cli()).toThrow('process.exit(1)')

      const written = stderrSpy.mock.calls.flat().join('')
      expect(written).toContain(`argument '${next}' is invalid`)
      expect(User.setStoragePath).not.toHaveBeenCalled()
      expect(User.persistPath).not.toHaveBeenCalled()
    })

    it('uses the storage path that is given', async () => {
      const { User } = await import('./user.js')
      vi.mocked(User.setStoragePath).mockClear()
      const { default: cli } = await import('./cli.js')
      process.argv = [
        'node',
        'homebridge',
        '-P',
        '/plugins',
        '-U',
        '/storage',
      ]

      cli()

      expect(User.setStoragePath).toHaveBeenCalledExactlyOnceWith('/storage')
      expect(exitSpy).not.toHaveBeenCalled()
    })
  })

  describe('a stop by signal', () => {
    it('tears the server down, once', async () => {
      const { default: cli } = await import('./cli.js')
      cli()
      const server = servers.at(-1)!

      signalHandlers.SIGTERM('SIGTERM', 15)
      signalHandlers.SIGINT('SIGINT', 2)

      expect(server.teardown).toHaveBeenCalledOnce()
    })

    it.each([
      { signal: 'SIGTERM', number: 15, exitCode: 143 },
      { signal: 'SIGINT', number: 2, exitCode: 130 },
    ])('ends the process with exit code $exitCode when the teardown after $signal takes more than 5 seconds', async ({ signal, number, exitCode }) => {
      const exit = vi.spyOn(process, 'exit').mockImplementation((() => {}) as never)
      const { default: cli } = await import('./cli.js')
      cli()

      signalHandlers[signal](signal, number)
      expect(exit).not.toHaveBeenCalled()
      // what the timer does when the 5 seconds are over
      const [forceExit] = setTimeoutSpy.mock.calls.find(([, ms]: any[]) => ms === 5000)
      forceExit()

      expect(exit).toHaveBeenCalledExactlyOnceWith(exitCode)
      exit.mockRestore()
    })
  })

  describe('a server that fails to start', () => {
    it('is a fatal error: it is logged, the exit code is 1 and the shutdown starts', async () => {
      const { Logger } = await import('./logger.js')
      vi.mocked(Logger.internal.error).mockClear()
      startOfNextServer = async () => {
        throw new Error('the port is in use')
      }
      const { default: cli } = await import('./cli.js')

      cli()
      const server = servers.at(-1)!
      await vi.waitFor(() => expect(server.teardown).toHaveBeenCalledOnce())

      expect(vi.mocked(Logger.internal.error).mock.calls.flat().join('\n')).toContain('Error: the port is in use')
      expect(process.exitCode).toBe(1)
    })

    it('does not ask for a second shutdown when the start fails while Homebridge is stopping', async () => {
      let failStart: (error: Error) => void = () => {}
      startOfNextServer = () => new Promise<void>((_resolve, reject) => {
        failStart = reject
      })
      const { default: cli } = await import('./cli.js')
      cli()

      signalHandlers.SIGTERM('SIGTERM', 15)
      failStart(new Error('stopped while starting'))
      await vi.waitFor(() => expect(process.exitCode).toBe(1))

      expect(servers.at(-1)!.teardown).toHaveBeenCalledOnce()
    })
  })

  describe('a fatal error', () => {
    async function logged(): Promise<string> {
      const { Logger } = await import('./logger.js')
      return vi.mocked(Logger.internal.error).mock.calls.flat().join('\n')
    }

    beforeEach(async () => {
      const { Logger } = await import('./logger.js')
      vi.mocked(Logger.internal.error).mockClear()
      const { default: cli } = await import('./cli.js')
      cli()
    })

    it('logs the stack of an Error', async () => {
      uncaughtException(new Error('plugin bug'))

      expect(await logged()).toContain('Error: plugin bug')
    })

    it.each([
      { thrown: 'device offline', shows: '\'device offline\'' },
      {
        thrown: { code: 42 },
        shows: '{ code: 42 }',
      },
      { thrown: null, shows: 'null' },
      { thrown: undefined, shows: 'undefined' },
    ])('says what was thrown when it is not an Error ($shows)', async ({ thrown, shows }) => {
      expect(() => uncaughtException(thrown)).not.toThrow()

      expect(await logged()).toContain(shows)
    })

    it('ends the process with exit code 1, also when the teardown finishes at once', () => {
      uncaughtException(new Error('plugin bug'))

      expect(process.exitCode).toBe(1)
    })

    it('leaves the exit code alone for a normal stop by signal', () => {
      signalHandlers.SIGTERM('SIGTERM', 15)

      expect(process.exitCode).toBeUndefined()
    })

    it('starts the shutdown, and does not send itself a signal to do so', () => {
      uncaughtException(new Error('plugin bug'))

      expect(servers.at(-1)!.teardown).toHaveBeenCalledOnce()
      expect(killSpy).not.toHaveBeenCalled()
    })

    it('does not say that it got a signal', async () => {
      const { Logger } = await import('./logger.js')
      vi.mocked(Logger.internal.info).mockClear()

      uncaughtException(new Error('plugin bug'))

      const said = vi.mocked(Logger.internal.info).mock.calls.map(call => format(...call)).join('\n')
      expect(said).toContain('Homebridge can not go on after this error, shutting down Homebridge...')
      expect(said).not.toContain('SIGTERM')
    })

    it('still says which signal it got for a stop by signal', async () => {
      const { Logger } = await import('./logger.js')
      vi.mocked(Logger.internal.info).mockClear()

      signalHandlers.SIGINT('SIGINT', 2)

      expect(vi.mocked(Logger.internal.info).mock.calls.map(call => format(...call)).join('\n')).toContain('Got SIGINT, shutting down Homebridge...')
    })

    it('ends the process with exit code 1, not that of a signal, when the teardown takes more than 5 seconds', () => {
      const exit = vi.spyOn(process, 'exit').mockImplementation((() => {}) as never)
      setTimeoutSpy.mockClear()

      uncaughtException(new Error('plugin bug'))
      // what the timer does when the 5 seconds are over
      const [forceExit] = setTimeoutSpy.mock.calls.find(([, ms]: any[]) => ms === 5000)
      forceExit()

      expect(exit).toHaveBeenCalledExactlyOnceWith(1)
      exit.mockRestore()
    })

    it('ends the process with exit code 1 when the error comes during a stop by signal that takes more than 5 seconds', () => {
      const exit = vi.spyOn(process, 'exit').mockImplementation((() => {}) as never)
      setTimeoutSpy.mockClear()

      signalHandlers.SIGTERM('SIGTERM', 15)
      uncaughtException(new Error('a bug during the teardown'))
      const [forceExit] = setTimeoutSpy.mock.calls.find(([, ms]: any[]) => ms === 5000)
      forceExit()

      expect(exit).toHaveBeenCalledExactlyOnceWith(1)
      exit.mockRestore()
    })

    it('shuts down once when a second error follows the first', () => {
      uncaughtException(new Error('plugin bug'))
      uncaughtException(new Error('a second bug, during the teardown'))

      expect(servers.at(-1)!.teardown).toHaveBeenCalledOnce()
      expect(process.exitCode).toBe(1)
    })
  })
})
