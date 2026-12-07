import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRunner, windowsCommandExists } from '../src/run.js'

/** @returns {Promise<string[]>} */
async function listCaptureTempFiles() {
  const entries = await readdir(tmpdir())
  return entries.filter((name) => name.startsWith('bmad-installer-'))
}

test('captures stdout, stderr, trailing newlines and exit code', async () => {
  const run = createRunner()
  const ok = await run({
    argv: [process.execPath, '-e', "process.stdout.write('out\\n'); process.stderr.write('err\\n')"],
  })
  assert.equal(ok.code, 0)
  assert.equal(ok.stdout, 'out\n')
  assert.equal(ok.stderr, 'err\n')
  assert.equal(ok.timedOut, false)
  assert.equal(ok.error, undefined)

  const fail = await run({
    argv: [process.execPath, '-e', "process.stdout.write('out'); process.stderr.write('err'); process.exit(3)"],
  })
  assert.equal(fail.code, 3)
  assert.equal(fail.stdout, 'out')
  assert.equal(fail.stderr, 'err')
  assert.equal(fail.timedOut, false)
  assert.equal(fail.error, undefined)

  const exitOne = await run({
    argv: [process.execPath, '-e', "process.stderr.write('boom'); process.exit(1)"],
  })
  assert.equal(exitOne.code, 1)
  assert.equal(exitOne.stderr, 'boom')
  assert.equal(exitOne.timedOut, false)
  assert.equal(exitOne.error, undefined)
})

test('captures output far past the stdout pipe buffer when the child calls process.exit', async () => {
  const run = createRunner()
  const result = await run({
    argv: [process.execPath, '-e', "process.stdout.write('x'.repeat(200000)); process.exit(0)"],
  })
  assert.equal(result.code, 0)
  assert.equal(result.stdout.length, 200000)
})

test('decodes multi-byte output across chunk boundaries', async () => {
  const run = createRunner()
  const script = "const s = 'café–'.repeat(20000); process.stdout.write(s); process.stderr.write(s)"
  const result = await run({ argv: [process.execPath, '-e', script] })
  assert.equal(result.stdout.length, 100000)
  assert.equal(result.stderr.length, 100000)
  assert.equal(result.stdout.includes('\uFFFD'), false)
  assert.equal(result.stderr.includes('\uFFFD'), false)
})

test('passes cwd and respects explicit env without leaking parent env', async () => {
  const run = createRunner()
  const dir = await realpath(tmpdir())
  const previousSentinel = process.env.BMAD_PARENT_SENTINEL
  process.env.BMAD_PARENT_SENTINEL = 'leak-check'
  try {
    const result = await run({
      argv: [
        process.execPath,
        '-e',
        'process.stdout.write(JSON.stringify({ cwd: process.cwd(), only: process.env.BMAD_TEST_ONLY ?? null, sentinel: process.env.BMAD_PARENT_SENTINEL ?? null }))',
      ],
      cwd: dir,
      env: { BMAD_TEST_ONLY: 'yes' },
    })
    assert.equal(result.code, 0)
    const payload = JSON.parse(result.stdout)
    assert.equal(payload.cwd, dir)
    assert.equal(payload.only, 'yes')
    assert.equal(payload.sentinel, null)
  } finally {
    if (previousSentinel === undefined) delete process.env.BMAD_PARENT_SENTINEL
    else process.env.BMAD_PARENT_SENTINEL = previousSentinel
  }
})

test('kills the child and reports timedOut on timeout', async () => {
  const run = createRunner()
  const result = await run({
    argv: [process.execPath, '-e', 'setTimeout(() => {}, 60000)'],
    timeoutMs: 200,
  })
  assert.equal(result.timedOut, true)
  assert.equal(result.code, null)
  assert.equal(result.error, undefined)
})

test('escalates from SIGTERM to SIGKILL via forceKillAfterDelay when a child traps SIGTERM', async () => {
  const run = createRunner({ forceKillAfterDelayMs: 200 })
  const started = Date.now()
  const result = await run({
    argv: [
      process.execPath,
      '-e',
      "process.on('SIGTERM', () => { process.stderr.write('trapped') }); setTimeout(() => {}, 60000)",
    ],
    timeoutMs: 250,
  })
  const elapsedMs = Date.now() - started

  assert.equal(result.timedOut, true)
  assert.equal(result.code, null)
  assert.equal(result.error, undefined)
  assert.ok(elapsedMs < 5000, `expected force kill to finish quickly, took ${elapsedMs}ms`)
  if (process.platform !== 'win32') {
    assert.ok(result.stderr.includes('trapped'), `expected child to trap SIGTERM before SIGKILL, stderr was: ${result.stderr}`)
  }
})

test('resolves with code null and an error for a missing executable', async () => {
  const run = createRunner()
  const result = await run({ argv: ['bmad-installer-does-not-exist-xyz'] })
  assert.equal(result.code, null)
  assert.equal(result.stdout, '')
  assert.equal(result.stderr, '')
  assert.equal(result.timedOut, false)
  assert.ok(result.error)
  assert.match(result.error, /ENOENT|bmad-installer-does-not-exist-xyz/)
})

test('windowsCommandExists resolves PATHEXT, cwd, and explicit paths while rejecting missing or directory matches', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'bmad-win-lookup-'))
  t.after(() => rm(root, { recursive: true, force: true }))

  const binDir = join(root, 'bin')
  const workDir = join(root, 'work')
  const subDir = join(workDir, 'sub')
  await mkdir(binDir)
  await mkdir(workDir)
  await mkdir(subDir)
  await mkdir(join(binDir, 'dir-only'))
  await writeFile(join(binDir, 'tool.CMD'), '@echo off\r\n')
  await writeFile(join(workDir, 'local.EXE'), '')
  await writeFile(join(subDir, 'rel.BAT'), '@echo off\r\n')

  const env = { Path: `"${binDir}"`, Pathext: '.EXE;.CMD;.BAT' }

  assert.equal(await windowsCommandExists('tool', { cwd: workDir, env }), true)
  assert.equal(await windowsCommandExists('tool.CMD', { cwd: workDir, env }), true)
  assert.equal(await windowsCommandExists('local', { cwd: workDir, env }), true)
  assert.equal(await windowsCommandExists('sub/rel', { cwd: workDir, env }), true)
  assert.equal(await windowsCommandExists('dir-only', { cwd: workDir, env }), false)
  assert.equal(await windowsCommandExists('sub/tool', { cwd: workDir, env }), false)
  assert.equal(await windowsCommandExists('bmad-installer-does-not-exist-xyz', { cwd: workDir, env }), false)
})

test('resolves with code null and an error for invalid cwd or empty argv', async () => {
  const run = createRunner()
  const badCwd = await run({
    argv: [process.execPath, '-e', ''],
    cwd: '/bmad-installer-nonexistent-cwd-xyz',
  })
  assert.equal(badCwd.code, null)
  assert.equal(badCwd.timedOut, false)
  assert.ok(badCwd.error)

  const emptyArgv = await run({ argv: [] })
  assert.equal(emptyArgv.code, null)
  assert.equal(emptyArgv.timedOut, false)
  assert.ok(emptyArgv.error)
})

test('leaves no temporary capture files or exit listeners behind across outcomes', async () => {
  const beforeFiles = new Set(await listCaptureTempFiles())
  const beforeListeners = process.listenerCount('exit')
  const run = createRunner({ forceKillAfterDelayMs: 150 })

  await run({ argv: [process.execPath, '-e', "process.stdout.write('ok')"] })
  await run({ argv: [process.execPath, '-e', "process.stdout.write('fail'); process.exit(2)"] })
  await run({ argv: ['bmad-installer-does-not-exist-xyz'] })
  await run({ argv: [] })
  await run({
    argv: [process.execPath, '-e', "process.on('SIGTERM', () => {}); setTimeout(() => {}, 60000)"],
    timeoutMs: 150,
  })

  const leaked = (await listCaptureTempFiles()).filter((name) => !beforeFiles.has(name))
  assert.deepEqual(leaked, [])
  assert.equal(process.listenerCount('exit'), beforeListeners)
})

test('debug option logs the command line and the exit', async () => {
  /** @type {string[]} */
  const lines = []
  const run = createRunner({ debug: true, log: (line) => lines.push(line) })
  await run({
    argv: [process.execPath, '-e', "process.stdout.write('hi'); process.stderr.write('warn')"],
    cwd: process.cwd(),
  })
  assert.ok(lines.some((line) => line.startsWith(`$ ${process.cwd()}:`)))
  assert.ok(lines.some((line) => line === 'exit 0'))
  assert.ok(lines.some((line) => line === 'hi'))
  assert.ok(lines.some((line) => line === 'warn'))
})
