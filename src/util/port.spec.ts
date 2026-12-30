import type { SocketOptions } from 'node:dgram'

import { createSocket, Socket } from 'node:dgram'
import { createServer } from 'node:net'

import { NodeJsNetwork } from '@matter/nodejs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { isMatterPortInUse, isPortInUse } from './port.js'

/** Listen on a free port, as another program would, until `close` is called. */
function holdPort(): Promise<{ port: number, close: () => Promise<void> }> {
  return new Promise((resolve) => {
    const server = createServer()
    server.listen(0, () => {
      resolve({
        port: (server.address() as { port: number }).port,
        close: () => new Promise<void>(done => server.close(() => done())),
      })
    })
  })
}

describe('isPortInUse', () => {
  it('says yes for a port another server is listening on, and no once it is free', async () => {
    const { port, close } = await holdPort()

    await expect(isPortInUse(port)).resolves.toBe(true)
    await close()
    await expect(isPortInUse(port)).resolves.toBe(false)
  })

  it('leaves the port free after asking', async () => {
    const { port, close } = await holdPort()
    await close()

    await isPortInUse(port)

    // a second ask would find the first one still listening otherwise
    await expect(isPortInUse(port)).resolves.toBe(false)
  })
})

/** Open a UDP socket on a free port, as another program would, until `close` is called. */
function holdUdpPort(options: SocketOptions, address: string): Promise<{ port: number, close: () => Promise<void> }> {
  return new Promise((resolve, reject) => {
    const socket = createSocket(options)
    socket.once('error', reject)
    socket.bind(0, address, () => {
      resolve({
        port: socket.address().port,
        close: () => new Promise<void>(done => socket.close(() => done())),
      })
    })
  })
}

/** Whether matter.js can open the port, with the two sockets its server node opens (ServerNetworkRuntime). */
async function matterJsCanOpen(port: number): Promise<boolean> {
  const network = new NodeJsNetwork()
  const open: { close: () => Promise<void> }[] = []
  try {
    open.push(await network.createUdpSocket({ type: 'udp6', listeningPort: port }))
    open.push(await network.createUdpSocket({ type: 'udp4', listeningPort: port }))
    return true
  } catch {
    return false
  } finally {
    for (const socket of open) {
      await socket.close()
    }
    await network.close()
  }
}

describe('isMatterPortInUse', () => {
  beforeEach(() => {
    // matter.js logs each socket it opens
    vi.spyOn(console, 'log').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it.each([
    {
      name: 'IPv6 and IPv4',
      options: { type: 'udp6' },
      address: '::',
    },
    {
      name: 'IPv6 only',
      options: { type: 'udp6', ipv6Only: true },
      address: '::',
    },
    {
      name: 'IPv4 only',
      options: { type: 'udp4' },
      address: '0.0.0.0',
    },
  ] as const)('says yes for a port another program holds on $name, and no once it is free', async ({ options, address }) => {
    const { port, close } = await holdUdpPort(options, address)

    await expect(isMatterPortInUse(port)).resolves.toBe(true)
    await close()
    await expect(isMatterPortInUse(port)).resolves.toBe(false)
    // asking leaves the port free
    await expect(isMatterPortInUse(port)).resolves.toBe(false)
  })

  // Some of these are in use on one system and free on another, so matter.js itself is the measure.
  it.each([
    {
      name: 'every address',
      options: { type: 'udp6' },
      address: '::',
    },
    {
      name: 'every IPv6 address',
      options: { type: 'udp6', ipv6Only: true },
      address: '::',
    },
    {
      name: 'every IPv4 address',
      options: { type: 'udp4' },
      address: '0.0.0.0',
    },
    {
      name: 'one IPv6 address',
      options: { type: 'udp6' },
      address: '::1',
    },
    {
      name: 'one IPv4 address',
      options: { type: 'udp4' },
      address: '127.0.0.1',
    },
    {
      name: 'every address, shared',
      options: { type: 'udp6', reuseAddr: true },
      address: '::',
    },
    {
      name: 'one IPv4 address, shared',
      options: { type: 'udp4', reuseAddr: true },
      address: '127.0.0.1',
    },
  ] as const)('gives the same answer as matter.js for a port held on $name', async ({ options, address }) => {
    const { port, close } = await holdUdpPort(options, address)
    try {
      expect(await isMatterPortInUse(port)).toBe(!await matterJsCanOpen(port))
    } finally {
      await close()
    }
  })

  it('says no for a TCP port in use, as matter.js opens UDP only', async () => {
    const { port, close } = await holdPort()
    try {
      await expect(isMatterPortInUse(port)).resolves.toBe(false)
      await expect(matterJsCanOpen(port)).resolves.toBe(true)
    } finally {
      await close()
    }
  })

  it.each(['EADDRNOTAVAIL', 'EAFNOSUPPORT', 'EACCES'])('says no when the port can not be tried (%s), as on a machine without IPv6', async (code) => {
    vi.spyOn(Socket.prototype, 'bind').mockImplementation(function (this: Socket) {
      queueMicrotask(() => this.emit('error', Object.assign(new Error(`bind ${code}`), { code })))
      return this
    })

    await expect(isMatterPortInUse(5540)).resolves.toBe(false)
  })

  it('leaves a port number that is not allowed to matter.js', async () => {
    await expect(isMatterPortInUse(70000)).resolves.toBe(false)
  })
})
