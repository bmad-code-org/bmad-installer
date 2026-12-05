import { randomUUID } from 'node:crypto'
import { closeSync, rmSync } from 'node:fs'
import { open, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execa } from 'execa'

/** @typedef {{ argv: string[], cwd?: string, env?: NodeJS.ProcessEnv, timeoutMs?: number }} RunRequest */
/** @typedef {{ code: number | null, stdout: string, stderr: string, timedOut: boolean, error?: string }} RunResult */
/** @typedef {(request: RunRequest) => Promise<RunResult>} Runner */
/** @typedef {{ fd: number, read(): Promise<string>, dispose(): Promise<void> }} Capture */

const DEFAULT_FORCE_KILL_AFTER_DELAY_MS = 5000

/** @type {Set<() => void>} */
const activeCleanups = new Set()

function runActiveCleanups() {
  for (const cleanup of activeCleanups) cleanup()
  activeCleanups.clear()
}

/** @param {() => void} cleanup */
function registerCleanup(cleanup) {
  if (activeCleanups.size === 0) process.on('exit', runActiveCleanups)
  activeCleanups.add(cleanup)
}

/** @param {() => void} cleanup */
function unregisterCleanup(cleanup) {
  activeCleanups.delete(cleanup)
  if (activeCleanups.size === 0) process.off('exit', runActiveCleanups)
}

/**
 * A spawned child's stdout pipe is a socket with an 8 KB buffer, and a child that ends with
 * `process.exit()` drops whatever has not drained. Execa's `stdout: { file }` still pipes through
 * Node streams, so captured stdout goes through a raw regular-file descriptor instead. The handle
 * is closed before reading or unlinking to avoid concurrent-handle `EBUSY` errors on Windows.
 * @returns {Promise<Capture>}
 */
async function openCapture() {
  const path = join(tmpdir(), `bmad-installer-${randomUUID()}`)
  const handle = await open(path, 'w+')
  let closed = false

  const closeHandle = async () => {
    if (closed) return
    closed = true
    await handle.close().catch(() => {})
  }

  const cleanupSync = () => {
    if (!closed) {
      closed = true
      try { closeSync(handle.fd) } catch {}
    }
    try { rmSync(path, { force: true }) } catch {}
  }

  registerCleanup(cleanupSync)

  return {
    fd: handle.fd,
    async read() {
      await closeHandle()
      try {
        return await readFile(path, 'utf8')
      } catch {
        return ''
      }
    },
    async dispose() {
      unregisterCleanup(cleanupSync)
      await closeHandle()
      await rm(path, { force: true }).catch(() => {})
    },
  }
}

/**
 * @param {RunRequest & { capture: Capture, forceKillAfterDelay: number }} request
 * @returns {Promise<RunResult>}
 */
async function runWithCapture(request) {
  const { capture, forceKillAfterDelay } = request
  const [command, ...args] = request.argv

  let execaResult
  try {
    execaResult = await execa(command, args, {
      cwd: request.cwd,
      env: request.env,
      extendEnv: false,
      stdin: 'ignore',
      // Execa's TS types restrict numeric fds to literals 1-9, though runtime forwards any fd directly.
      stdout: /** @type {import('execa').StdoutStderrOption} */ (/** @type {unknown} */ (capture.fd)),
      stderr: 'pipe',
      timeout: request.timeoutMs,
      forceKillAfterDelay,
      reject: false,
      stripFinalNewline: false,
      windowsHide: true,
    })
  } catch (err) {
    return { code: null, stdout: '', stderr: '', timedOut: false, error: String(err) }
  }

  const stdout = await capture.read()
  const stderr = typeof execaResult.stderr === 'string' ? execaResult.stderr : ''
  const code = execaResult.exitCode ?? null
  const timedOut = execaResult.timedOut
  const error = execaResult.originalMessage
    ?? (execaResult.failed && code === null && !execaResult.isTerminated && !timedOut
      ? execaResult.shortMessage ?? 'Command failed'
      : undefined)

  return error === undefined
    ? { code, stdout, stderr, timedOut }
    : { code, stdout, stderr, timedOut, error }
}

/**
 * @param {{ debug?: boolean, log?: (line: string) => void, forceKillAfterDelayMs?: number }} [options]
 * @returns {Runner}
 */
export function createRunner(options = {}) {
  const debug = options.debug ?? false
  const log = options.log ?? ((line) => process.stderr.write(`${line}\n`))
  const forceKillAfterDelay = options.forceKillAfterDelayMs ?? DEFAULT_FORCE_KILL_AFTER_DELAY_MS

  /** @type {Runner} */
  return async function run(request) {
    const { argv, cwd } = request
    if (debug) log(`$ ${cwd ?? process.cwd()}: ${argv.join(' ')}`)

    /** @type {Capture} */
    let capture
    try {
      capture = await openCapture()
    } catch (err) {
      return { code: null, stdout: '', stderr: '', timedOut: false, error: String(err) }
    }

    try {
      const result = await runWithCapture({ ...request, capture, forceKillAfterDelay })
      if (debug) {
        log(`exit ${result.code}`)
        if (result.stdout) log(result.stdout)
        if (result.stderr) log(result.stderr)
      }
      return result
    } finally {
      await capture.dispose()
    }
  }
}
