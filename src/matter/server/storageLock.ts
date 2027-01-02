/**
 * Clears a matter.js storage lock that is provably left over.
 *
 * matter.js locks a node's storage folder with two files, `matter.lock` and
 * `matter.pid`, and removes them when the process exits. A process that is
 * killed hard (a container stopped past its timeout, an out-of-memory kill, a
 * power cut) leaves them behind. On the next start matter.js treats the lock
 * as held whenever ANY process with the stored process id is alive. Process
 * ids are small and repeat in a container, so that id often belongs to some
 * other program by then, and Matter never starts again until the files are
 * deleted by hand (#4047).
 *
 * A process that started after the lock was written can not be the one that
 * wrote it. That is the only case handled here: the lock is removed and
 * matter.js is asked again. Anything that can not be proven is left alone.
 *
 * "Started after the lock was written" is told in one of two ways:
 *
 * 1. By the owner record: a Homebridge that takes the lock writes down which
 *    process it is (see {@link recordStorageLockOwner}), in a form that does
 *    not depend on the clock. The process that has the id now either is that
 *    one, or it is not. This is the proof that is used when there is a record.
 * 2. By the times, when there is no record (a lock of an older Homebridge, or
 *    of a run that was killed before it wrote one): the start time of the
 *    process against the time the lock file was written. This compares two
 *    readings of the clock, so it is only as good as the clock. On a computer
 *    with no clock of its own (a Raspberry Pi) the time jumps forward when the
 *    network sets it. A lock that a running Homebridge wrote before the jump
 *    then looks older than its own process, and was taken from it.
 */

import { execFile } from 'node:child_process'
import { readFile, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import process from 'node:process'

import { Logger } from '../../logger.js'

const log = Logger.withPrefix('Matter/Server')

const LOCK_FILE = 'matter.lock'
const PID_FILE = 'matter.pid'

/**
 * Where Homebridge's own record of the process that took the lock is kept: a
 * file next to the locked folder, not in it. matter.js keeps one file per
 * stored value in that folder, and a file of ours does not belong among them.
 */
export function lockOwnerRecordPath(directory: string): string {
  return `${join(directory)}.lock-owner.json`
}

/** Clock ticks per second in /proc/<pid>/stat. 100 on every Linux build Node.js supports. */
const LINUX_CLOCK_TICKS = 100

/**
 * How much later than the lock a process must have started before the lock is
 * called left over. Covers the rounding of the start time (whole seconds from
 * `ps`, hundredths from /proc).
 */
const START_AFTER_LOCK_MARGIN_MS = 5000

/**
 * The start time of a process from the contents of /proc/<pid>/stat and
 * /proc/uptime (Linux), in milliseconds since the epoch.
 */
export function parseProcStartTime(procStat: string, procUptime: string, now: number): number | undefined {
  // The second field is the command in brackets and may itself hold spaces and
  // brackets, so count the fields from the last closing bracket: the field
  // after it is field 3, and the start time (in clock ticks since boot) is 22.
  const afterCommand = procStat.slice(procStat.lastIndexOf(')') + 1).trim().split(/\s+/)
  const startTicks = Number.parseFloat(afterCommand[22 - 3])
  const uptimeSeconds = Number.parseFloat(procUptime)
  if (!Number.isFinite(startTicks) || !Number.isFinite(uptimeSeconds)) {
    return undefined
  }
  return now - (uptimeSeconds - startTicks / LINUX_CLOCK_TICKS) * 1000
}

/**
 * When the process with this id started, in milliseconds since the epoch, or
 * undefined when that can not be found out.
 */
export async function processStartTime(pid: number): Promise<number | undefined> {
  try {
    const [procStat, procUptime] = await Promise.all([
      readFile(`/proc/${pid}/stat`, 'utf-8'),
      readFile('/proc/uptime', 'utf-8'),
    ])
    return parseProcStartTime(procStat, procUptime, Date.now())
  } catch {
    // no /proc (macOS, BSD): ask ps
  }

  return new Promise((resolve) => {
    execFile('ps', [
      '-o',
      'lstart=',
      '-p',
      String(pid),
    ], {
      env: { ...process.env, LC_ALL: 'C' },
      timeout: 5000,
    }, (error, stdout) => {
      const started = error
        ? Number.NaN
        : Date.parse(stdout.trim())
      resolve(Number.isFinite(started)
        ? started
        : undefined)
    })
  })
}

/**
 * What tells one process from every other one that has had, or will have, the
 * same process id, without a reading of the clock: undefined when that can
 * not be found out (the process is gone, say).
 *
 * On Linux: the id of this boot of the computer, and the moment the process
 * started, counted in clock ticks from that boot. Elsewhere (macOS, BSD): the
 * start time as `ps` prints it. The kernel noted that once, when the process
 * started, so it reads the same however the clock is set afterwards.
 */
export async function processIdentity(pid: number): Promise<string | undefined> {
  try {
    const [procStat, bootId] = await Promise.all([
      readFile(`/proc/${pid}/stat`, 'utf-8'),
      readFile('/proc/sys/kernel/random/boot_id', 'utf-8'),
    ])
    // field 22, counted from the last closing bracket as in parseProcStartTime
    const startTicks = procStat.slice(procStat.lastIndexOf(')') + 1).trim().split(/\s+/)[22 - 3]
    return startTicks && /^\d+$/.test(startTicks) && bootId.trim()
      ? `linux:${bootId.trim()}:${startTicks}`
      : undefined
  } catch {
    // no /proc (macOS, BSD), or no such process: ask ps
  }

  return new Promise((resolve) => {
    execFile('ps', [
      '-o',
      'lstart=',
      '-p',
      String(pid),
    ], {
      env: { ...process.env, LC_ALL: 'C' },
      timeout: 5000,
    }, (error, stdout) => {
      const started = stdout?.trim()
      resolve(error || !started
        ? undefined
        : `ps:${started}`)
    })
  })
}

/**
 * Write down that this process holds the storage lock in `directory`. Call it
 * once matter.js has taken the lock. A later start that finds the lock held
 * can then tell, whatever the clock says, whether the process that has the
 * lock's id now is the one that took the lock.
 *
 * Nothing depends on the record being there: without it the times are used.
 *
 * @param directory the folder matter.js locked (a node's storage folder)
 * @param identityOf how to tell a process from others with its id (injectable for tests)
 */
export async function recordStorageLockOwner(
  directory: string,
  identityOf: (pid: number) => Promise<string | undefined> = processIdentity,
): Promise<void> {
  try {
    const identity = await identityOf(process.pid)
    if (identity === undefined) {
      return
    }
    await writeFile(lockOwnerRecordPath(directory), JSON.stringify({ pid: process.pid, identity }), { encoding: 'utf-8', mode: 0o600 })
  } catch (error) {
    log.debug(`Could not write the owner record of the Matter storage lock in ${directory}:`, error)
  }
}

/** The owner record in `directory`, when it is there and names the process `pid`. */
async function recordedIdentityOf(directory: string, pid: number): Promise<string | undefined> {
  try {
    const record: unknown = JSON.parse(await readFile(lockOwnerRecordPath(directory), 'utf-8'))
    if (record && typeof record === 'object' && 'pid' in record && record.pid === pid && 'identity' in record && typeof record.identity === 'string' && record.identity) {
      return record.identity
    }
  } catch {
    // no record, or not one of ours
  }
  return undefined
}

/**
 * Remove the storage lock in `directory` when the live process that has the
 * lock's process id is proven not to be the process that took the lock.
 *
 * @param directory the folder matter.js locked (a node's storage folder)
 * @param startTimeOf how to find a process's start time (injectable for tests)
 * @param identityOf how to tell a process from others with its id (injectable for tests)
 * @returns true when a lock was removed
 */
export async function reclaimStaleStorageLock(
  directory: string,
  startTimeOf: (pid: number) => Promise<number | undefined> = processStartTime,
  identityOf: (pid: number) => Promise<string | undefined> = processIdentity,
): Promise<boolean> {
  const lockPath = join(directory, LOCK_FILE)
  const pidPath = join(directory, PID_FILE)

  let pidFile: string
  let pid: number
  let lockedAt: number
  try {
    pidFile = await readFile(pidPath, 'utf-8')
    pid = Number.parseInt(pidFile.trim().split(/\s+/)[0], 10)
    lockedAt = (await stat(pidPath)).mtimeMs
    await stat(lockPath)
  } catch {
    // no lock here, or no process id to go by: matter.js deals with that itself
    return false
  }

  // Our own id, or an id nobody has: matter.js already handles both.
  if (!Number.isFinite(pid) || pid <= 0 || pid === process.pid) {
    return false
  }

  let proof: string
  const recordedIdentity = await recordedIdentityOf(directory, pid)
  if (recordedIdentity !== undefined) {
    // The process that took the lock wrote down which one it is. No clock is
    // read: the process that has the id now is that one, or it is another.
    const identity = await identityOf(pid)
    if (identity === undefined || identity === recordedIdentity) {
      return false
    }
    proof = 'but that is not the process that took the lock: it is a later one that was given the same id'
  } else {
    const startedAt = await startTimeOf(pid)
    if (startedAt === undefined || startedAt <= lockedAt + START_AFTER_LOCK_MARGIN_MS) {
      return false
    }
    proof = `but that process started at ${new Date(startedAt).toISOString()}, after the lock was written at ${new Date(lockedAt).toISOString()}`
  }

  // The look at the process took time. If the lock changed hands in it (the
  // old one was released and another start took a new one), it is not the
  // lock that was judged, and it stays.
  try {
    if (await readFile(pidPath, 'utf-8') !== pidFile) {
      return false
    }
  } catch {
    return false
  }

  log.warn(
    `Removing a Matter storage lock left behind by an earlier run in ${directory}: it names process ${pid}, ${proof}. `
    + 'This happens when Homebridge was killed before it could shut down (for example a container stopped past its timeout).',
  )
  // The lock file last: it is the one matter.js goes by.
  await rm(pidPath, { force: true })
  await rm(lockPath, { force: true })
  return true
}
