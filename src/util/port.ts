import { createSocket } from 'node:dgram'
import { createServer } from 'node:net'

import { Logger } from '../logger.js'

const log = Logger.internal

/**
 * Read a TCP port from the config: a whole number from 1 to 65535. A number
 * written as a text ("51826") is taken as that number, as it was by Node.js
 * for a bridge port; anything else gives `undefined`.
 */
export function parsePort(value: unknown): number | undefined {
  const port = typeof value === 'string' && /^\d+$/.test(value.trim())
    ? Number(value)
    : value
  return typeof port === 'number' && Number.isInteger(port) && port >= 1 && port <= 65535
    ? port
    : undefined
}

/**
 * Turn the `port` of a bridge block (the main bridge, or the `_bridge` of a
 * child bridge) into a number, in place. One that is not valid is logged and
 * taken out, so the bridge gets a random port.
 *
 * @param bridge - the block from the config, if there is one
 * @param setting - the name of the setting, for the message (`bridge.port`)
 */
export function readBridgePort(bridge: { port?: number } | undefined, setting: string): void {
  // No port, or 0, lets the system pick a free one
  if (!bridge || bridge.port === undefined || bridge.port === null || bridge.port === 0) {
    return
  }

  const port = parsePort(bridge.port)
  if (port === undefined) {
    log.error(`Value provided in ${setting} is not valid: it must be a whole number from 1 to 65535. Using a random port instead.`)
  }
  bridge.port = port
}

/**
 * Whether another program is listening on a TCP port already.
 *
 * HAP-NodeJS has no error listener on the server it opens for an accessory, so
 * a port that is taken ends the process with an uncaught EADDRINUSE. Asking
 * first lets Homebridge say what is wrong, and pick another port where it can.
 * The port is tried on every address, as HAP-NodeJS listens by default. Any
 * other problem with the port counts as "not in use": it is then left to
 * HAP-NodeJS to report.
 */
export function isPortInUse(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = createServer()
    probe.unref()
    probe.once('error', (error: Error & { code?: string }) => {
      resolve(error.code === 'EADDRINUSE')
    })
    probe.listen(port, () => {
      probe.close(() => resolve(false))
    })
  })
}

/**
 * Whether another program holds a UDP port that a Matter server needs.
 *
 * It asks for the same two sockets as matter.js opens, in the same way: IPv6 only on every
 * address, then IPv4 on every address, and neither of them shared. matter.js does not start when
 * either is in use. Any other problem (no IPv6 on this machine, a port that is not allowed) counts
 * as "not in use", as for {@link isPortInUse}: it is left to matter.js to report.
 */
export async function isMatterPortInUse(port: number): Promise<boolean> {
  return await isUdpPortInUse('udp6', port) || await isUdpPortInUse('udp4', port)
}

function isUdpPortInUse(type: 'udp4' | 'udp6', port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = createSocket({ type, ipv6Only: type === 'udp6' })
    const finish = (inUse: boolean): void => {
      probe.close(() => resolve(inUse))
    }
    probe.unref()
    probe.once('error', (error: Error & { code?: string }) => finish(error.code === 'EADDRINUSE'))
    try {
      probe.bind(port, () => finish(false))
    } catch {
      // a port number that Node.js does not accept
      finish(false)
    }
  })
}
