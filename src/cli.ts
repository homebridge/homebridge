import type { HomebridgeOptions } from './server.js'

import process from 'node:process'
import { inspect } from 'node:util'

import { HAPStorage } from '@homebridge/hap-nodejs'
import { Command, InvalidArgumentError } from 'commander'
import { satisfies } from 'semver'

import { Logger } from './logger.js'
import { isUnhandledServerRefusal, logUnhandledServerRefusal } from './matter/serverRefusal.js'
import { Server } from './server.js'
import { User } from './user.js'
import getVersion, { getRequiredNodeVersion } from './version.js'

import 'source-map-support/register.js'

type Signals = NodeJS.Signals

const log = Logger.internal

const requiredNodeVersion = getRequiredNodeVersion()
if (requiredNodeVersion && !satisfies(process.version, requiredNodeVersion)) {
  log.warn(`Homebridge requires a Node.js version of ${requiredNodeVersion} which does \
not satisfy the current Node.js version of ${process.version}. You may need to upgrade your installation of Node.js - see https://homebridge.io/w/JTKEF`)
}

/**
 * Read the value of `-P` or `-U`. commander takes the next word as the value
 * even when it is the next option: with an empty variable, `-U $HB_DIR -I`
 * stored everything in a folder called "-I" and dropped `-I`. A path that
 * really starts with a dash can be written as `./-name`.
 */
function pathArgument(path: string): string {
  if (path.startsWith('-')) {
    throw new InvalidArgumentError('This looks like the next option, not a path. Give the path, or write a path that starts with a dash as ./-name.')
  }
  return path
}

export default function cli(): void {
  let insecureAccess = false
  let hideQRCode = false
  let keepOrphans = false
  let customPluginPath: string | undefined
  let strictPluginResolution = false
  let noLogTimestamps = false
  let debugModeEnabled = false
  let forceColourLogging = false
  let customStoragePath: string | undefined

  let shuttingDown = false

  // `-P` and `-U` need a value (`<path>`). With an optional value (`[path]`) a start script that ran
  // `homebridge -U $HB_DIR` with an empty variable was not stopped: Homebridge started with the default
  // storage folder, which may be the wrong one.
  const program = new Command()
  program
    .version(getVersion())
    .allowExcessArguments()
    .option('-C, --color', 'force color in logging', () => forceColourLogging = true)
    .option('-D, --debug', 'turn on debug level logging', () => debugModeEnabled = true)
    .option('-I, --insecure', 'let any device on the network read and control accessories without pairing (the Homebridge UI needs this to control accessories)', () => insecureAccess = true)
    .option('-P, --plugin-path <path>', 'look for plugins installed at <path> as well as the default locations (<path> can also point to a single plugin)', path => customPluginPath = pathArgument(path))
    .option('-Q, --no-qrcode', 'do not issue QRcode in logging', () => hideQRCode = true)
    .option('-K, --keep-orphans', 'keep cached accessories for which the associated plugin is not loaded', () => keepOrphans = true)
    .option('-T, --no-timestamp', 'do not issue timestamps in logging', () => noLogTimestamps = true)
    .option('-U, --user-storage-path <path>', 'look for homebridge user files at <path> instead of the default location (~/.homebridge)', path => customStoragePath = pathArgument(path))
    .option('--strict-plugin-resolution', 'only load plugins from the --plugin-path if set, otherwise from the primary global node_modules', () => strictPluginResolution = true)
    .parse(process.argv)

  if (noLogTimestamps) {
    Logger.setTimestampEnabled(false)
  }

  if (debugModeEnabled) {
    Logger.setDebugEnabled(true)
  }

  if (forceColourLogging) {
    Logger.forceColor()
  }

  // Said at every start, so that nobody runs like this without knowing. At
  // info level, not as a warning: the Homebridge UI starts Homebridge with -I
  // unless it is told not to, so on most installs it is on by choice.
  if (insecureAccess) {
    log.info('Insecure mode (-I) is on: any device on your network can read and control your accessories without pairing. The Homebridge UI needs this mode to control accessories.')
  }

  if (customStoragePath) {
    User.setStoragePath(customStoragePath)
  }

  // Initialize HAP-NodeJS with a custom persist directory
  HAPStorage.setCustomStoragePath(User.persistPath())

  const options: HomebridgeOptions = {
    keepOrphanedCachedAccessories: keepOrphans,
    insecureAccess,
    hideQRCode,
    customPluginPath,
    noLogTimestamps,
    debugModeEnabled,
    forceColourLogging,
    customStoragePath,
    strictPluginResolution,
  }

  const server = new Server(options)

  /**
   * Stop Homebridge, once: for a signal and for a fatal error alike.
   *
   * @param reason what the log gives as the reason, as the start of a sentence
   * @param forcedExitCode the exit code when the teardown takes more than 5 seconds
   */
  const shutdown = (reason: string, forcedExitCode: number): void => {
    if (shuttingDown) {
      return
    }
    shuttingDown = true

    log.info('%s, shutting down Homebridge...', reason)
    // Force-exit fallback if teardown stalls. unref() so the timer doesn't
    // hold the event loop open when teardown finishes promptly — otherwise
    // every shutdown waits the full 5s even after cleanup completes.
    //
    // A fatal error sets the exit code to 1, and that holds here too: also
    // for an error that comes while a stop by signal is under way.
    setTimeout(() => process.exit(Number(process.exitCode) || forcedExitCode), 5000).unref()

    void server.teardown()
  }

  const signalHandler = (signal: Signals, signalNum: number): void => {
    shutdown(`Got ${signal}`, 128 + signalNum)
  }
  process.on('SIGINT', signalHandler.bind(undefined, 'SIGINT', 2))
  process.on('SIGTERM', signalHandler.bind(undefined, 'SIGTERM', 15))

  // Anything can be thrown or rejected with, not only an Error: a text, null,
  // a plain object. Whatever it is, say what stopped Homebridge.
  const errorHandler = (error: unknown): void => {
    log.error(error instanceof Error
      ? (error.stack ?? error.message)
      : `Homebridge is stopping on a thrown value that is not an Error: ${inspect(error)}`)

    // A fatal error is not a clean stop. Without this the process ended with
    // exit code 0 whenever the teardown finished before the force-exit timer,
    // and a supervisor set to restart on failure (docker, systemd) did not.
    process.exitCode = 1

    // The shutdown was started by sending this process a SIGTERM. The log
    // then said "Got SIGTERM" after a crash, as if something had stopped
    // Homebridge from outside, and a teardown of more than 5 seconds ended
    // with the exit code of a signal (143) in place of 1.
    shutdown('Homebridge can not go on after this error', 1)
  }
  process.on('uncaughtException', (error: unknown, origin: string) => {
    // The one error that is not fatal: Homebridge's own Matter server is not there, and a plugin
    // did not handle that its accessories were refused.
    if (isUnhandledServerRefusal(error, origin)) {
      logUnhandledServerRefusal(error)
      return
    }
    errorHandler(error)
  })
  server.start().catch(errorHandler)
}
