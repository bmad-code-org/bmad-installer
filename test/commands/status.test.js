import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { status } from '../../src/commands/status.js'
import { uvInstallCommand } from '../../src/preflight.js'
import {
  fakeBmadScripts,
  fakePrompts,
  fakeRunner,
  fakeSkillsCli,
  listed,
  makeDeps,
  messages,
  options,
  statusOf,
  tempDir,
} from '../helpers/command-fakes.js'

/** @typedef {import('../../src/bmad-scripts.js').StatusReport} StatusReport */
/** @typedef {import('../../src/skills-cli.js').ListedSkill} ListedSkill */

/** @param {{ uv?: boolean, lists: ListedSkill[][], report?: StatusReport, cwd?: string }} script */
function statusDeps(script) {
  const { prompts, said } = fakePrompts()
  const { runner, calls } = fakeRunner({ uv: script.uv })
  const { cli } = fakeSkillsCli({ lists: script.lists })
  const { scripts } = fakeBmadScripts({ statuses: [script.report ?? statusOf()] })
  return { deps: makeDeps({ prompts, skillsCli: cli, bmadScripts: scripts, runner, cwd: script.cwd }), said, calls }
}

/** @param {Partial<import('../../src/cli.js').CliOptions>} [patch] */
function statusOptions(patch = {}) {
  return options({ command: 'status', yes: true, ...patch })
}

test('status without uv warns uvMissing, prints a limited summary, and exits 1', async () => {
  const { deps, said } = statusDeps({ uv: false, lists: [[listed('bmad'), listed('bmod-core-tools'), listed('bmod-method')]] })

  assert.equal(await status(statusOptions(), deps), 1)
  assert.ok(said.warns.includes(messages.uvMissing.replace('{installCommand}', uvInstallCommand(messages))))
  assert.equal(said.notes.length, 1)
  assert.ok(said.notes[0].includes('BMad Core Tools, BMad Method'))
  assert.ok(said.notes[0].includes('Skills installed: 3'))
})

test('status in a v6-only project fails with legacyNoV7 and exits 1', async (t) => {
  const dir = await tempDir(t)
  await mkdir(join(dir, '_bmad', '_config'), { recursive: true })
  await writeFile(join(dir, '_bmad', '_config', 'manifest.yaml'), 'modules: []\n')

  for (const uv of [true, false]) {
    const { deps, said } = statusDeps({ uv, lists: [[]], cwd: dir })
    assert.equal(await status(statusOptions({ directory: dir }), deps), 1)
    assert.deepEqual(said.fails, [messages.legacyNoV7])
    assert.deepEqual(said.notes, [])
  }
})

test('nothing installed without the bmad skill', async () => {
  const { deps, said } = statusDeps({ lists: [[listed('bmad-prd')]] })

  assert.equal(await status(statusOptions(), deps), 1)
  assert.deepEqual(said.fails, [messages.nothingInstalled])
  assert.deepEqual(said.notes, [])
})

test('an unfinished install prints the report and exits 1', async () => {
  const { deps, said, calls } = statusDeps({ lists: [[listed('bmad'), listed('bmod-method')]] })

  assert.equal(await status(statusOptions(), deps), 1)
  assert.equal(said.notes.length, 1)
  const lines = said.notes[0].split('\n')
  assert.equal(lines[0], messages.reportTitle)
  assert.equal(lines[1], 'Not finished yet. Next: bmad setup')
  assert.ok(lines.some((line) => line.startsWith('BMad Method 6.13.0-next')))
  assert.deepEqual(calls, [['uv', '--version']])
  assert.deepEqual(said.finish, [])
})

test('a finished install exits 0', async () => {
  const report = statusOf({ current: true, next: null })
  const { deps, said } = statusDeps({ lists: [[listed('bmad')]], report })

  assert.equal(await status(statusOptions(), deps), 0)
  assert.ok(said.notes[0].includes(messages.reportCurrent))
})
