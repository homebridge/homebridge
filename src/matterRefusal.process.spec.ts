import type { ChildProcess } from 'node:child_process'
import type { Socket as UdpSocket } from 'node:dgram'

import { execFile, spawn } from 'node:child_process'
import { createSocket } from 'node:dgram'
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { connect, createServer } from 'node:net'
import { platform, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { promisify } from 'node:util'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const REPO = resolve(import.meta.dirname, '..')
const LOOPBACK = platform() === 'darwin'
  ? 'lo0'
  : 'lo'

/** What the plugin does once Homebridge has launched. It never handles an error, except in 'caught'. */
type Mode = 'unhandled'
  | 'unhandled after the server stopped'
  | 'caught'
  | 'a rejection with an error'
  | 'a rejection with a text'
  | 'a thrown error'
  | 'an own error with the text of the refusal'
  | 'the refusal thrown again outside a promise'
  | 'another error after two unhandled refusals'
  | 'another error after a refusal that a capture callback took'
  | 'a registration in the initialiser'

const PLUGIN = `
export default (api) => {
  const register = () => api.matter.registerPlatformAccessories('homebridge-refusal-probe', 'RefusalProbe', [{
    UUID: api.hap.uuid.generate('refusal-probe-light'),
    displayName: 'Light',
    deviceType: api.matter.deviceTypes.OnOffLight,
    manufacturer: 'Test',
    model: 'Test',
    serialNumber: 'T-1',
    context: {},
    clusters: { onOff: { onOff: false } },
  }])
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms))

  const modes = {
    'unhandled': register,
    'unhandled after the server stopped': async () => {
      // end the real node behind Homebridge's back, as matter.js does after an internal error
      const server = api._matterManager.matterServer
      while (!server.isServerRunning()) {
        await pause(50)
      }
      await server.serverNode.close()
      await register()
    },
    'caught': async () => {
      try {
        await register()
      } catch (error) {
        console.log('CAUGHT ' + JSON.stringify([error.constructor === Error, error.name, Object.keys(error), error.message]))
      }
    },
    'a rejection with an error': async () => {
      throw new Error('plugin bug')
    },
    'a rejection with a text': async () => {
      throw 'plugin bug'
    },
    'a thrown error': async () => {
      setTimeout(() => {
        throw new Error('plugin bug')
      })
    },
    'an own error with the text of the refusal': async () => {
      await register().catch((error) => {
        throw new Error(error.message, { cause: error })
      })
    },
    'the refusal thrown again outside a promise': async () => {
      await register().catch((error) => {
        setTimeout(() => {
          throw error
        })
      })
    },
    'another error after two unhandled refusals': async () => {
      setTimeout(() => {
        throw new Error('plugin bug')
      }, 500)
      register()
      await register()
    },
    'another error after a refusal that a capture callback took': async () => {
      process.setUncaughtExceptionCaptureCallback(() => {})
      setTimeout(() => {
        process.setUncaughtExceptionCaptureCallback(null)
        throw new Error('plugin bug')
      }, 500)
      await register()
    },
  }

  api.registerPlatform('homebridge-refusal-probe', 'RefusalProbe', class {
    constructor(log, config) {
      api.on('didFinishLaunching', async () => {
        setTimeout(() => console.log('STILL RUNNING ' + process.pid), 2000)
        await modes[config.mode]?.()
      })
    }

    configureAccessory() {}
  })

  if (process.env.REFUSAL_PROBE_EARLY && api.matter) {
    register()
  }
}
`

/**
 * What an error that no plugin handles does to a real Homebridge: the real code, built into a
 * temporary folder and started with bin/homebridge.js, with its child bridges as real processes.
 */
describe('a Matter registration that Homebridge refuses, in a real process', () => {
  let root: string
  let pluginPath: string
  let held: UdpSocket
  let sequence = 0
  const running = new Set<ChildProcess>()

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'hb-matter-refusal-'))

    const app = join(root, 'app')
    mkdirSync(app)
    await promisify(execFile)(process.execPath, [
      join(REPO, 'node_modules', 'typescript', 'bin', 'tsc'),
      '-p',
      join(REPO, 'tsconfig.json'),
      '--outDir',
      join(app, 'dist'),
      '--noCheck',
      '--declaration',
      'false',
    ])
    cpSync(join(REPO, 'bin'), join(app, 'bin'), { recursive: true })
    cpSync(join(REPO, 'package.json'), join(app, 'package.json'))
    symlinkSync(join(REPO, 'node_modules'), join(app, 'node_modules'), 'junction')

    pluginPath = join(root, 'homebridge-refusal-probe')
    mkdirSync(pluginPath)
    writeFileSync(join(pluginPath, 'index.js'), PLUGIN)
    writeFileSync(join(pluginPath, 'package.json'), JSON.stringify({
      name: 'homebridge-refusal-probe',
      version: '1.0.0',
      type: 'module',
      main: 'index.js',
      keywords: ['homebridge-plugin'],
      engines: { homebridge: '>=2.0.0' },
    }))

    // the port that another program holds
    held = createSocket({ type: 'udp6', ipv6Only: true })
    await new Promise<void>((done, fail) => {
      held.once('error', fail)
      held.bind(0, done)
    })
  }, 60000)

  afterAll(async () => {
    for (const child of running) {
      child.kill('SIGKILL')
    }
    await new Promise<void>(done => held.close(done))
    rmSync(root, { recursive: true, force: true, maxRetries: 5 })
  })

  async function freePort(): Promise<number> {
    const server = createServer()
    await new Promise<void>(done => server.listen(0, done))
    const { port } = server.address() as { port: number }
    await new Promise(done => server.close(done))
    return port
  }

  function answers(port: number): Promise<boolean> {
    return new Promise((done) => {
      const socket = connect(port, '127.0.0.1')
      socket.once('connect', () => done(true))
      socket.once('error', () => done(false))
      socket.once('close', () => socket.destroy())
      setTimeout(() => socket.destroy(), 1000).unref()
    })
  }

  async function start(bridge: 'main' | 'child', mode: Mode, options: { portInUse: boolean }) {
    const id = String(++sequence).padStart(2, '0')
    const storage = join(root, `storage-${id}`)
    mkdirSync(storage)

    const block = async (first: string, matter: boolean) => ({
      name: `Refusal probe ${id}`,
      username: `${first}:0E:0E:0E:0F:${id}`,
      port: await freePort(),
      pin: '031-45-154',
      bind: [LOOPBACK],
      ...(matter && {
        matter: {
          port: options.portInUse
            ? held.address().port
            : await freePort(),
        },
      }),
    })
    const main = await block('0E', bridge === 'main')
    const child = bridge === 'child'
      ? await block('1E', true)
      : undefined
    writeFileSync(join(storage, 'config.json'), JSON.stringify({
      bridge: main,
      platforms: [
        { platform: 'RefusalProbe', mode, _bridge: child },
      ],
    }))

    const homebridge = spawn(process.execPath, [
      join(root, 'app', 'bin', 'homebridge.js'),
      '-U',
      storage,
      '-P',
      pluginPath,
      '--strict-plugin-resolution',
      '-T',
      '-Q',
    ], {
      env: {
        ...process.env,
        ...(mode === 'a registration in the initialiser' && { REFUSAL_PROBE_EARLY: '1' }),
      },
    })
    running.add(homebridge)

    let output = ''
    homebridge.stdout.on('data', data => output += data)
    homebridge.stderr.on('data', data => output += data)
    const ended = new Promise<number | null>((done) => {
      homebridge.once('close', (code) => {
        running.delete(homebridge)
        done(code)
      })
    })

    return {
      hapPort: (child ?? main).port,
      output: () => output,
      ended,
      stop: () => {
        homebridge.kill('SIGTERM')
        return ended
      },
      /** Wait for a line. Fails with all output when Homebridge, or its child bridge, ends without it, or takes too long. */
      async line(text: string): Promise<void> {
        const deadline = Date.now() + 25000
        while (!output.includes(text)) {
          if (homebridge.exitCode !== null || homebridge.signalCode !== null) {
            await ended
            expect(output).toContain(text)
          }
          if (output.includes('Child bridge will automatically restart') || Date.now() > deadline) {
            expect(output).toContain(text)
          }
          await new Promise(done => setTimeout(done, 25))
        }
      },
    }
  }

  const count = (output: string, text: string) => output.split(text).length - 1

  describe.each(['main', 'child'] as const)('on the %s bridge', (bridge) => {
    it.concurrent.each([
      { mode: 'unhandled', portInUse: true, reason: 'failed to start (' },
      { mode: 'unhandled after the server stopped', portInUse: false, reason: 'has stopped.' },
    ] as const)('keeps running when the plugin does not handle it: $mode', async ({ mode, portInUse, reason }) => {
      const homebridge = await start(bridge, mode, { portInUse })

      await homebridge.line('The plugin did not handle this error')
      await homebridge.line('STILL RUNNING')

      // in plain words, once, and with no stack
      const output = homebridge.output()
      const line = output.split('\n').filter(text => text.includes('The plugin did not handle this error'))
      expect(line).toHaveLength(1)
      expect(line[0]).toContain(`homebridge-refusal-probe: Cannot register Matter accessories — the Matter server for this bridge ${reason}`)
      expect(line[0]).toContain('Homebridge keeps running')
      expect(output).not.toMatch(/registerPlatformAccessories \(file:/)
      expect(await answers(homebridge.hapPort)).toBe(true)

      // a normal stop is still a normal stop
      expect(await homebridge.stop()).toBe(0)
      expect(count(homebridge.output(), 'Child bridge starting')).toBe(bridge === 'child'
        ? 1
        : 0)
      expect(homebridge.output()).not.toContain('Child bridge ended (code 1,')
    }, 60000)

    it.concurrent('gives a plugin that catches it the same plain error as before', async () => {
      const homebridge = await start(bridge, 'caught', { portInUse: true })

      await homebridge.line('STILL RUNNING')

      const caught = /CAUGHT (.*)/.exec(homebridge.output())
      const [plain, name, keys, message] = JSON.parse(caught![1])
      expect([plain, name, keys]).toEqual([true, 'Error', []])
      expect(message).toMatch(/^homebridge-refusal-probe: Cannot register Matter accessories — the Matter server for this bridge failed to start \(.*already in use.*\)\. See the error at start-up in the log\. HomeKit accessories are not affected\.$/)
      expect(homebridge.output()).not.toContain('did not handle this error')
      expect(await homebridge.stop()).toBe(0)
    }, 60000)
  })

  // `shows`: a part of what is logged. `refusals`: how many refusals were survived before the end.
  const OTHER_ERRORS = [
    { mode: 'a rejection with an error', shows: 'Error: plugin bug', refusals: 0 },
    { mode: 'a rejection with a text', shows: 'plugin bug', refusals: 0 },
    { mode: 'a thrown error', shows: 'Error: plugin bug', refusals: 0 },
    { mode: 'an own error with the text of the refusal', shows: 'Error: homebridge-refusal-probe: Cannot register', refusals: 0 },
    { mode: 'the refusal thrown again outside a promise', shows: 'Error: homebridge-refusal-probe: Cannot register', refusals: 0 },
    { mode: 'another error after two unhandled refusals', shows: 'Error: plugin bug', refusals: 2 },
    { mode: 'a registration in the initialiser', shows: 'before Homebridge has finished launching', refusals: 0 },
  ] as const

  it.concurrent.each(OTHER_ERRORS)('the main bridge ends as before on $mode', async ({ mode, shows, refusals }) => {
    const homebridge = await start('main', mode, { portInUse: true })

    // 1 also when the shutdown runs into its five second limit, which an error during the start can do
    expect(await homebridge.ended).toBe(1)
    expect(homebridge.output()).toContain('Homebridge can not go on after this error, shutting down Homebridge...')
    // nothing stopped it from outside
    expect(homebridge.output()).not.toContain('Got SIGTERM')
    expect(homebridge.output()).toContain(shows)
    expect(count(homebridge.output(), 'did not handle this error')).toBe(refusals)
  }, 60000)

  it.concurrent.each([
    ...OTHER_ERRORS,
    // the refusal goes to the callback of the plugin, and must leave nothing behind
    { mode: 'another error after a refusal that a capture callback took', shows: 'Error: plugin bug', refusals: 0 },
  ] as const)('a child bridge ends and is started again as before on $mode', async ({ mode, shows, refusals }) => {
    const homebridge = await start('child', mode, { portInUse: true })

    await homebridge.line('Child bridge will automatically restart in 10 seconds (restart attempt 1 of 4).')
    expect(homebridge.output()).toContain('Child bridge ended (code 1, signal null).')
    // cut off at once: no teardown of its own
    expect(homebridge.output()).not.toContain('shutting down child bridge process')
    expect(homebridge.output()).toContain(shows)
    expect(count(homebridge.output(), 'did not handle this error')).toBe(refusals)
    await homebridge.stop()
  }, 60000)
})
