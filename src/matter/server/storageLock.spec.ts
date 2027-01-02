import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { Logger } from '../../logger.js'
import { lockOwnerRecordPath, parseProcStartTime, processIdentity, processStartTime, reclaimStaleStorageLock, recordStorageLockOwner } from './storageLock.js'

describe('matter storage lock', () => {
  let root: string
  let directory: string
  const lockedAt = new Date('2026-11-10T12:00:00Z')

  /** Write the two lock files matter.js leaves behind, dated `lockedAt`. */
  function leaveLock(pid: number | string): void {
    writeFileSync(join(directory, 'matter.lock'), '')
    writeFileSync(join(directory, 'matter.pid'), `${pid} 0123456789abcdef`)
    utimesSync(join(directory, 'matter.pid'), lockedAt, lockedAt)
  }

  const lockExists = () => existsSync(join(directory, 'matter.lock')) || existsSync(join(directory, 'matter.pid'))

  beforeEach(() => {
    // the locked folder is a sub folder: the owner record is kept next to it
    root = mkdtempSync(join(tmpdir(), 'hb-matter-lock-'))
    directory = join(root, 'node')
    mkdirSync(directory)
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.restoreAllMocks()
    rmSync(root, { recursive: true, force: true })
  })

  describe('reclaimStaleStorageLock', () => {
    it('removes a lock whose process id now belongs to a process that started later', async () => {
      leaveLock(160)
      const startedLater = async () => lockedAt.getTime() + 60_000

      await expect(reclaimStaleStorageLock(directory, startedLater)).resolves.toBe(true)

      expect(lockExists()).toBe(false)
    })

    it('keeps a lock whose process was already running when it was written', async () => {
      leaveLock(160)
      const startedEarlier = async () => lockedAt.getTime() - 60_000

      await expect(reclaimStaleStorageLock(directory, startedEarlier)).resolves.toBe(false)

      expect(lockExists()).toBe(true)
    })

    it('keeps a lock whose process started within the margin of the lock time', async () => {
      leaveLock(160)

      await expect(reclaimStaleStorageLock(directory, async () => lockedAt.getTime() + 2000)).resolves.toBe(false)

      expect(lockExists()).toBe(true)
    })

    it('keeps a lock when the start time of its process can not be found', async () => {
      leaveLock(160)

      await expect(reclaimStaleStorageLock(directory, async () => undefined)).resolves.toBe(false)

      expect(lockExists()).toBe(true)
    })

    it.each([
      {
        pid: String(process.pid),
        why: 'held by this process',
      },
      { pid: 'garbage', why: 'with no usable process id' },
    ])('leaves a lock $why to matter.js', async ({ pid }) => {
      leaveLock(pid)
      const startTimeOf = vi.fn(async () => lockedAt.getTime() + 60_000)

      await expect(reclaimStaleStorageLock(directory, startTimeOf)).resolves.toBe(false)

      expect(startTimeOf).not.toHaveBeenCalled()
      expect(lockExists()).toBe(true)
    })

    describe('with the owner record of the Homebridge that took the lock', () => {
      const ownerFile = () => lockOwnerRecordPath(directory)
      const recordOwner = (pid: number, identity: string) => writeFileSync(ownerFile(), JSON.stringify({ pid, identity }))

      // A computer with no clock of its own: Homebridge starts and takes the lock, then the
      // network sets the time, far forward. By the times, its process started after the lock.
      it('keeps the lock of a process that is still running, whatever the times say', async () => {
        leaveLock(160)
        recordOwner(160, 'linux:boot-1:4200')
        const startTimeOf = vi.fn(async () => lockedAt.getTime() + 3_600_000)

        await expect(reclaimStaleStorageLock(directory, startTimeOf, async () => 'linux:boot-1:4200')).resolves.toBe(false)

        expect(lockExists()).toBe(true)
        expect(startTimeOf).not.toHaveBeenCalled()
      })

      // The other way round: the clock was set back, so by the times the new process is older than the lock.
      it('removes the lock when the process id went to another process, whatever the times say', async () => {
        leaveLock(160)
        recordOwner(160, 'linux:boot-1:4200')
        const warn = vi.spyOn(Logger.withPrefix('Matter/Server'), 'warn').mockImplementation(() => {})
        const startTimeOf = vi.fn(async () => lockedAt.getTime() - 3_600_000)

        await expect(reclaimStaleStorageLock(directory, startTimeOf, async () => 'linux:boot-2:977')).resolves.toBe(true)

        expect(lockExists()).toBe(false)
        expect(warn).toHaveBeenCalledWith(expect.stringContaining('that is not the process that took the lock'))
      })

      it('keeps the lock when the process can not be told from others', async () => {
        leaveLock(160)
        recordOwner(160, 'linux:boot-1:4200')

        await expect(reclaimStaleStorageLock(directory, async () => lockedAt.getTime() + 60_000, async () => undefined)).resolves.toBe(false)

        expect(lockExists()).toBe(true)
      })

      it.each([
        {
          what: 'is about another process id',
          record: JSON.stringify({ pid: 161, identity: 'linux:boot-1:4200' }),
        },
        { what: 'can not be read', record: '{ "pid": 160, "ident' },
        {
          what: 'has no identity',
          record: JSON.stringify({ pid: 160 }),
        },
      ])('goes by the times when the record $what', async ({ record }) => {
        leaveLock(160)
        writeFileSync(ownerFile(), record)
        const identityOf = vi.fn(async () => 'linux:boot-1:4200')

        await expect(reclaimStaleStorageLock(directory, async () => lockedAt.getTime() + 60_000, identityOf)).resolves.toBe(true)

        expect(lockExists()).toBe(false)
        expect(identityOf).not.toHaveBeenCalled()
      })
    })

    it('keeps a lock that changed hands while its process was looked at', async () => {
      leaveLock(160)
      const startedLater = async () => {
        // the old lock was released, and another start took a new one
        writeFileSync(join(directory, 'matter.pid'), '161 fedcba9876543210')
        return lockedAt.getTime() + 60_000
      }

      await expect(reclaimStaleStorageLock(directory, startedLater)).resolves.toBe(false)

      expect(readFileSync(join(directory, 'matter.pid'), 'utf-8')).toBe('161 fedcba9876543210')
      expect(existsSync(join(directory, 'matter.lock'))).toBe(true)
    })

    it('does nothing when the folder is not locked', async () => {
      await expect(reclaimStaleStorageLock(directory, async () => Date.now())).resolves.toBe(false)
    })
  })

  describe('parseProcStartTime', () => {
    // field 22 (start time) is 12345 ticks = 123.45 s after boot
    const fieldsAfterCommand = 'S 1 160 160 0 -1 4194560 100 0 0 0 5 3 0 0 20 0 11 0 12345 1000000 500'

    it('works out the start time from the ticks since boot and the uptime', () => {
      const now = Date.parse('2026-11-10T13:00:00Z')

      // up for 1000 s, started 123.45 s after boot: 876.55 s ago
      expect(parseProcStartTime(`160 (node) ${fieldsAfterCommand}`, '1000.00 3500.12\n', now)).toBe(now - 876_550)
    })

    it('copes with spaces and brackets in the command name', () => {
      const now = Date.parse('2026-11-10T13:00:00Z')

      expect(parseProcStartTime(`160 (my (odd) name) ${fieldsAfterCommand}`, '1000.00 3500.12\n', now)).toBe(now - 876_550)
    })

    it('returns undefined for content it does not understand', () => {
      expect(parseProcStartTime('160 (node) S 1', '1000.00', Date.now())).toBeUndefined()
      expect(parseProcStartTime(`160 (node) ${fieldsAfterCommand}`, '', Date.now())).toBeUndefined()
    })
  })

  describe('processStartTime', () => {
    it('finds a start time in the past for a live process', async () => {
      const started = await processStartTime(process.pid)

      expect(started).toBeLessThanOrEqual(Date.now())
      // this test run is not hours old
      expect(started).toBeGreaterThan(Date.now() - 6 * 60 * 60 * 1000)
    })

    it('returns undefined for a process that does not exist', async () => {
      await expect(processStartTime(2 ** 30)).resolves.toBeUndefined()
    })
  })

  describe('processIdentity', () => {
    it('is the same each time for a live process, and differs between two processes', async () => {
      const own = await processIdentity(process.pid)

      expect(own).toMatch(/^(linux|ps):./)
      expect(await processIdentity(process.pid)).toBe(own)
      // the first process of the computer started long before this one
      expect(await processIdentity(1)).not.toBe(own)
    })

    it('returns undefined for a process that does not exist', async () => {
      await expect(processIdentity(2 ** 31 - 2)).resolves.toBeUndefined()
    })
  })

  describe('recordStorageLockOwner', () => {
    it('writes down this process', async () => {
      await recordStorageLockOwner(directory)

      expect(JSON.parse(readFileSync(lockOwnerRecordPath(directory), 'utf-8'))).toEqual({ pid: process.pid, identity: await processIdentity(process.pid) })
    })

    // Windows has no such file modes
    it.skipIf(process.platform === 'win32')('writes a record only its owner can read', async () => {
      await recordStorageLockOwner(directory)

      expect(statSync(lockOwnerRecordPath(directory)).mode & 0o777).toBe(0o600)
    })

    it('a record written by a process keeps the lock of that process from a later start', async () => {
      // the lock of this very process, as another start would find it
      leaveLock(160)
      await recordStorageLockOwner(directory, async () => 'linux:boot-1:4200')
      writeFileSync(lockOwnerRecordPath(directory), readFileSync(lockOwnerRecordPath(directory), 'utf-8').replace(String(process.pid), '160'))

      await expect(reclaimStaleStorageLock(directory, async () => lockedAt.getTime() + 3_600_000, async () => 'linux:boot-1:4200')).resolves.toBe(false)

      expect(lockExists()).toBe(true)
    })

    it('writes nothing, and does not fail, when this process can not be told from others or the folder is gone', async () => {
      await recordStorageLockOwner(directory, async () => undefined)
      expect(existsSync(lockOwnerRecordPath(directory))).toBe(false)

      vi.spyOn(Logger.prototype, 'debug').mockImplementation(() => {})
      await expect(recordStorageLockOwner(join(root, 'gone', 'node'))).resolves.toBeUndefined()
    })
  })
})
