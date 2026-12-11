import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { install } from '../../src/commands/install.js'
import { uvInstallCommand } from '../../src/preflight.js'
import { Cancelled } from '../../src/prompts.js'
import { createSkillsCli } from '../../src/skills-cli.js'
import {
  RECORDS,
  detectWith,
  fakeBmadScripts,
  fakePrompts,
  fakeRunner,
  fakeSkillsCli,
  listed,
  makeDeps,
  messages,
  only,
  options,
  statusOf,
  tempDir,
} from '../helpers/command-fakes.js'

/** @typedef {import('../../src/bmad-scripts.js').Migration} Migration */

/**
 * A project whose `folder` holds every module record.
 * @param {string} dir
 * @param {string} folder
 */
function heldBy(dir, folder) {
  return detectWith(['bmod-core-tools', 'bmod-method', 'bmod-toolsmith', 'bmad-founder-agent-advisor'].map((record) => join(dir, folder, record)))
}

test('--yes takes the default modules and asks nothing', async (t) => {
  const dir = await tempDir(t)
  const { prompts, asked } = fakePrompts()
  const { cli, requests } = fakeSkillsCli({ lists: [[], RECORDS.map(listed)] })
  const { scripts } = fakeBmadScripts({ statuses: [statusOf(), statusOf()] })

  const code = await install(
    options({ directory: dir, yes: true }),
    makeDeps({ prompts, skillsCli: cli, bmadScripts: scripts, cwd: dir }),
  )

  assert.equal(code, 0)
  assert.deepEqual(asked, ['intro'])
  assert.deepEqual(only(requests).map((request) => request.source), [
    'bmad-code-org/BMAD-METHOD/skills/core-tools',
    'bmad-code-org/BMAD-METHOD/skills/method',
    'bmad-code-org/BMAD-METHOD/skills/toolsmith',
  ])
  for (const request of only(requests)) {
    assert.deepEqual(request.skills, ['*'])
    assert.deepEqual(request.agents, ['universal'])
  }
})

test('selecting OpenCode creates skill commands in .opencode/commands', async (t) => {
  const dir = await tempDir(t)
  const skillDir = join(dir, '.agents', 'skills', 'bmad-agent-pm')
  await mkdir(skillDir, { recursive: true })
  await writeFile(join(skillDir, 'SKILL.md'), '---\nname: bmad-agent-pm\ndescription: Manage product plans\n---\n')
  const { prompts } = fakePrompts()
  const { cli } = fakeSkillsCli({
    lists: [[], [
      { ...listed('bmad'), path: join(dir, '.agents', 'skills', 'bmad') },
      { ...listed('bmad-agent-pm'), path: skillDir },
    ]],
  })

  const code = await install(
    options({ directory: dir, yes: true, tools: 'opencode' }),
    makeDeps({ prompts, skillsCli: cli, bmadScripts: fakeBmadScripts({ statuses: [statusOf(), statusOf()] }).scripts, cwd: dir }),
  )

  assert.equal(code, 0)
  assert.equal(
    await readFile(join(dir, '.opencode', 'commands', 'bmad-agent-pm.md'), 'utf8'),
    '---\ndescription: "Manage product plans"\n---\n\n@skills/bmad-agent-pm\n',
  )
})

test('a skipped skill is reported and turns the run into an exit 1', async (t) => {
  const dir = await tempDir(t)
  const { prompts, said } = fakePrompts()
  const { cli } = fakeSkillsCli({
    lists: [[], RECORDS.map(listed)],
    add: (request) => request.source.endsWith('/method')
      ? [{ name: 'bmad-build', status: 'installed' }, { name: 'bmad-agent-pm', status: 'skipped', reason: 'No matching skill found in source' }]
      : [{ name: 'bmad', status: 'installed' }],
  })
  const { scripts } = fakeBmadScripts({ statuses: [statusOf(), statusOf()] })

  const code = await install(
    options({ directory: dir, yes: true }),
    makeDeps({ prompts, skillsCli: cli, bmadScripts: scripts, cwd: dir }),
  )

  assert.equal(code, 1)
  assert.ok(said.warns.some((warning) => warning.includes('Failed to install bmad-agent-pm: No matching skill found in source')))
  assert.ok(said.notes.at(-1)?.startsWith(messages.summaryTitleProblems))
})

test('the run stops when bmad did not land in the project', async (t) => {
  const dir = await tempDir(t)
  const { prompts, said } = fakePrompts()
  const { cli, requests } = fakeSkillsCli({ lists: [[], []] })
  const { scripts } = fakeBmadScripts({ statuses: [statusOf()] })

  const code = await install(
    options({ directory: dir, yes: true }),
    makeDeps({ prompts, skillsCli: cli, bmadScripts: scripts, cwd: dir }),
  )

  assert.equal(code, 1)
  assert.deepEqual(said.fails, [messages.firstInstallNotInProject.replace('{directory}', dir)])
  assert.equal(only(requests).length, 3)
})

test('a record call that failed is explained', async (t) => {
  const dir = await tempDir(t)
  const { prompts, said } = fakePrompts()
  const { cli } = fakeSkillsCli({
    lists: [[], []],
    add: () => [{ status: 'failed', error: 'Failed to clone repository' }],
  })
  const { scripts } = fakeBmadScripts({ statuses: [statusOf()] })

  const code = await install(
    options({ directory: dir, yes: true }),
    makeDeps({ prompts, skillsCli: cli, bmadScripts: scripts, cwd: dir }),
  )

  assert.equal(code, 1)
  assert.equal(said.fails.length, 1)
  assert.ok(said.fails[0].includes('Failed to clone repository'))
})

test('a failure on a Node below the skills CLI floor says so, a clean run never does', async (t) => {
  const dir = await tempDir(t)
  const hint = messages.nodeBelowSkillsFloor.replace('{version}', '22.13.0')
  const failing = fakePrompts()
  const { cli } = fakeSkillsCli({ lists: [[], []], add: () => [{ status: 'failed', error: 'Failed to clone repository' }] })
  const { scripts } = fakeBmadScripts({ statuses: [statusOf()] })
  await install(options({ directory: dir, yes: true }), { ...makeDeps({ prompts: failing.prompts, skillsCli: cli, bmadScripts: scripts, cwd: dir }), node: '22.13.0' })
  assert.ok(failing.said.fails[0].endsWith(hint), failing.said.fails[0])

  const clean = fakePrompts()
  const ok = fakeSkillsCli({ lists: [[], RECORDS.map(listed)] })
  const okScripts = fakeBmadScripts({ statuses: [statusOf(), statusOf()] })
  await install(options({ directory: dir, yes: true }), { ...makeDeps({ prompts: clean.prompts, skillsCli: ok.cli, bmadScripts: okScripts.scripts, cwd: dir }), node: '22.13.0' })
  assert.equal([...clean.said.warns, ...clean.said.fails].some((text) => text.includes('22.13.0')), false)
})

test('migrations are listed only for the major jump this run made', async (t) => {
  const dir = await tempDir(t)
  const before = statusOf()
  const after = statusOf()
  after.modules[1].version = '7.0.0'
  /** @param {Partial<Migration>} patch @returns {Migration} */
  const migration = (patch) => ({
    module: 'method', path: 'm.toml', file: '/p/m.toml', from: '6', to: '7', title: 'Move v6 artifacts', ...patch,
  })
  const { prompts, said } = fakePrompts()
  const { cli } = fakeSkillsCli({ lists: [[listed('bmad'), listed('bmod-method')], RECORDS.map(listed)] })
  const { scripts } = fakeBmadScripts({
    statuses: [before, after, after],
    migrations: [
      migration({}),
      migration({ from: '5', to: '6', title: 'Older jump' }),
      migration({ module: 'cis', title: 'Not chosen' }),
    ],
  })

  const code = await install(
    options({ directory: dir, tools: 'claude-code' }),
    makeDeps({ prompts, skillsCli: cli, bmadScripts: scripts, cwd: dir }),
  )

  assert.equal(code, 0)
  const listedMigrations = said.notes.find((note) => note.startsWith(messages.migrationsAvailable))
  assert.ok(listedMigrations)
  assert.deepEqual(listedMigrations.split('\n'), [
    messages.migrationsAvailable,
    'Move v6 artifacts (method, 6 to 7)',
  ])
  assert.ok(said.says.some((line) => line.startsWith(messages.foundModules)))
})

test('choosing quick update on an existing install runs the update flow', async (t) => {
  const dir = await tempDir(t)
  const { prompts, said, asked } = fakePrompts({ existing: 'update' })
  const { cli, requests } = fakeSkillsCli({ lists: [[listed('bmad'), listed('bmod-method')]] })
  const { scripts } = fakeBmadScripts({ statuses: [statusOf(), statusOf()] })
  const { runner, calls } = fakeRunner()

  const code = await install(
    options({ directory: dir }),
    makeDeps({ prompts, skillsCli: cli, bmadScripts: scripts, cwd: dir, runner }),
  )

  assert.equal(code, 0)
  assert.equal(calls.filter((argv) => argv.join(' ') === 'uv --version').length, 1, 'preflight ran twice')
  assert.ok(asked.includes('existing'))
  assert.equal(asked.includes('modules'), false)
  assert.deepEqual(only(requests).map((request) => request.source), [
    'bmad-code-org/BMAD-METHOD/skills/core-tools',
    'bmad-code-org/BMAD-METHOD/skills/method',
  ])
  assert.ok(said.notes.at(-1)?.startsWith(messages.summaryTitleUpdated))
})

test('unticking an installed module keeps it and says so', async (t) => {
  const dir = await tempDir(t)
  const { prompts, said } = fakePrompts({ modules: ['founder'] })
  const { cli, requests } = fakeSkillsCli({ lists: [[listed('bmad'), listed('bmod-core-tools'), listed('bmod-method')], RECORDS.map(listed)] })
  const installed = statusOf()
  installed.modules.forEach((entry) => { entry.absent_skills = [] })
  const { scripts } = fakeBmadScripts({ statuses: [installed, installed, installed] })

  await install(options({ directory: dir }), makeDeps({ prompts, skillsCli: cli, bmadScripts: scripts, cwd: dir, detect: heldBy(dir, '.claude/skills') }))

  const expectedKept = messages.modulesKept.replace('{modules}', 'BMad Method')
  assert.ok(said.warns.includes(expectedKept), said.warns.join('\n'))
  assert.deepEqual(only(requests).map((request) => request.source), ['bmad-code-org/BMAD-METHOD/skills/founder'])

  const flagRun = fakePrompts()
  const flagCli = fakeSkillsCli({ lists: [[listed('bmad'), listed('bmod-core-tools'), listed('bmod-method')], RECORDS.map(listed)] })
  await install(
    options({ directory: dir, yes: true, modules: 'founder' }),
    makeDeps({ prompts: flagRun.prompts, skillsCli: flagCli.cli, bmadScripts: fakeBmadScripts({ statuses: [installed, installed] }).scripts, cwd: dir, detect: heldBy(dir, '.claude/skills') }),
  )
  assert.ok(flagRun.said.warns.includes(expectedKept))
})

test('--modules with a folder installs that module whole next to the listed ones', async (t) => {
  const dir = await tempDir(t)
  const { prompts } = fakePrompts()
  const { cli, requests } = fakeSkillsCli({ lists: [[], RECORDS.map(listed)] })
  const { scripts } = fakeBmadScripts({ statuses: [statusOf(), statusOf()] })

  const code = await install(
    options({ directory: dir, yes: true, modules: 'method,acme/mods/skills/widgets' }),
    makeDeps({ prompts, skillsCli: cli, bmadScripts: scripts, cwd: dir }),
  )

  assert.equal(code, 0)
  assert.deepEqual(only(requests).map((request) => [request.source, request.skills]), [
    ['bmad-code-org/BMAD-METHOD/skills/core-tools', ['*']],
    ['bmad-code-org/BMAD-METHOD/skills/method', ['*']],
    ['acme/mods/skills/widgets', ['*']],
  ])
})

test('a module from a folder gets its migrations listed when the install crosses a major version', async (t) => {
  const dir = await tempDir(t)
  const before = statusOf()
  before.modules.push({ ...before.modules[1], module: 'widgets', folder: 'bmod-widgets', version: '6.2.0' })
  const after = structuredClone(before)
  after.modules[2].version = '7.0.0'
  const { prompts, said } = fakePrompts()
  const { cli } = fakeSkillsCli({ lists: [[listed('bmad')], RECORDS.map(listed)] })
  const { scripts } = fakeBmadScripts({
    statuses: [before, after],
    migrations: [{ module: 'widgets', path: 'w.toml', file: '/p/w.toml', from: '6', to: '7', title: 'Move widget files' }],
  })

  await install(
    options({ directory: dir, yes: true, modules: 'acme/mods/skills/widgets' }),
    makeDeps({ prompts, skillsCli: cli, bmadScripts: scripts, cwd: dir }),
  )

  assert.ok(said.notes.some((note) => note.includes('Move widget files (widgets, 6 to 7)')), said.notes.join('\n---\n'))
})

test('--modules with code#ref installs that module from the branch, even when it is already installed', async (t) => {
  const dir = await tempDir(t)
  const installed = statusOf()
  for (const entry of installed.modules) entry.absent_skills = []
  const { prompts, said } = fakePrompts()
  const { cli, requests } = fakeSkillsCli({ lists: [RECORDS.map(listed), RECORDS.map(listed)] })
  const { scripts } = fakeBmadScripts({ statuses: [installed, installed] })

  await install(
    options({ directory: dir, yes: true, modules: 'method#dev', tools: 'claude-code' }),
    makeDeps({ prompts, skillsCli: cli, bmadScripts: scripts, cwd: dir, detect: heldBy(dir, '.claude/skills') }),
  )

  assert.deepEqual(only(requests).map((request) => request.source), ['bmad-code-org/BMAD-METHOD/skills/method#dev'])
  assert.equal(said.warns.some((warning) => warning.includes('Still installed')), false)
  assert.ok(said.plain.some((text) => text.includes('-m method#dev')))
})

test('picking a module that needs another installs both and says so', async (t) => {
  const dir = await tempDir(t)
  const { prompts, said } = fakePrompts()
  const { cli, requests } = fakeSkillsCli({ lists: [[], RECORDS.map(listed)] })
  const { scripts } = fakeBmadScripts({ statuses: [statusOf(), statusOf()] })

  await install(options({ directory: dir, yes: true, modules: 'loop' }), makeDeps({ prompts, skillsCli: cli, bmadScripts: scripts, cwd: dir }))

  assert.deepEqual(only(requests).map((request) => request.source), [
    'bmad-code-org/BMAD-METHOD/skills/core-tools',
    'bmad-code-org/BMAD-METHOD/skills/method',
    'bmad-code-org/bmad-loop/skills',
  ])
  assert.ok(said.says.includes(messages.modulesRequired.replace('{modules}', 'BMad Method')))
})

test('a required module already installed is not announced', async (t) => {
  const dir = await tempDir(t)
  const { prompts, said } = fakePrompts()
  const { cli } = fakeSkillsCli({ lists: [RECORDS.map(listed), RECORDS.map(listed)] })
  const { scripts } = fakeBmadScripts({ statuses: [statusOf(), statusOf()] })

  await install(options({ directory: dir, yes: true, modules: 'bmad-loop' }), makeDeps({ prompts, skillsCli: cli, bmadScripts: scripts, cwd: dir }))

  assert.equal(said.says.some((line) => line.startsWith('Also installing')), false)
})

test('a module complete for one agent is still added for a newly picked agent', async (t) => {
  const dir = await tempDir(t)
  const installed = statusOf()
  for (const entry of installed.modules) entry.absent_skills = []
  const { prompts } = fakePrompts()
  const { cli, requests } = fakeSkillsCli({ lists: [RECORDS.map(listed), RECORDS.map(listed)] })
  const { scripts } = fakeBmadScripts({ statuses: [installed, installed] })

  await install(
    options({ directory: dir, yes: true, modules: 'method', tools: 'codex' }),
    makeDeps({ prompts, skillsCli: cli, bmadScripts: scripts, cwd: dir, detect: heldBy(dir, '.claude/skills') }),
  )
  assert.deepEqual(only(requests).map((request) => [request.source, request.agents]), [
    ['bmad-code-org/BMAD-METHOD/skills/core-tools', ['codex']],
    ['bmad-code-org/BMAD-METHOD/skills/method', ['codex']],
  ])

  const again = fakeSkillsCli({ lists: [RECORDS.map(listed), RECORDS.map(listed)] })
  await install(
    options({ directory: dir, yes: true, modules: 'method', tools: 'claude-code' }),
    makeDeps({ prompts, skillsCli: again.cli, bmadScripts: fakeBmadScripts({ statuses: [installed, installed] }).scripts, cwd: dir, detect: heldBy(dir, '.claude/skills') }),
  )
  assert.deepEqual(only(again.requests), [], 'the same agent again adds nothing')
})

test('a project with only missing locked skills installs as a fresh project', async (t) => {
  const dir = await tempDir(t)
  const { prompts, asked, said } = fakePrompts({ modules: ['method'] })
  const missingLock = JSON.stringify([
    { name: 'bmad', path: null, scope: 'project', agents: [], source: 'bmad-code-org/BMAD-METHOD', status: 'missing' },
    { name: 'bmod-core-tools', path: null, scope: 'project', agents: [], source: 'bmad-code-org/BMAD-METHOD', status: 'missing' },
    { name: 'bmod-toolsmith', path: null, scope: 'project', agents: [], source: 'bmad-code-org/BMAD-METHOD', status: 'missing' },
  ])
  const afterInstall = JSON.stringify(RECORDS.map((name) => listed(name)))
  let listCount = 0
  /** @type {import('../../src/run.js').Runner} */
  const runner = async (request) => {
    if (request.argv[0] === 'uv') return { code: 0, stdout: 'uv 0.5.31\n', stderr: '', timedOut: false }
    if (request.argv.includes('list')) {
      listCount += 1
      return { code: 0, stdout: listCount === 1 ? missingLock : afterInstall, stderr: '', timedOut: false }
    }
    return { code: 0, stdout: JSON.stringify([{ name: 'bmad', status: 'installed' }]), stderr: '', timedOut: false }
  }
  const cli = createSkillsCli({ runner, env: { PATH: '/usr/bin' }, telemetry: false, copy: false, metadata: { installer: 'bmad-method', version: '7.0.0-next.0' } })
  const { scripts } = fakeBmadScripts({ statuses: [statusOf()] })

  const code = await install(
    options({ directory: dir, tools: 'claude-code' }),
    makeDeps({ prompts, skillsCli: cli, bmadScripts: scripts, cwd: dir, runner }),
  )

  assert.equal(code, 0)
  assert.equal(asked.includes('existing'), false)
  assert.equal(said.warns.some((warning) => warning.includes('Still installed')), false)
})

test('installing without uv warns uvMissing, skips bmad scripts, and still prints the summary', async (t) => {
  const dir = await tempDir(t)
  const { prompts, said } = fakePrompts()
  const { cli, requests } = fakeSkillsCli({ lists: [[], RECORDS.map(listed)] })
  const { runner } = fakeRunner({ uv: false })
  let migrationsCalled = false
  const scripts = /** @type {any} */ ({
    async status() {
      throw new Error('setup.py --status should not run without uv')
    },
    async migrations() {
      migrationsCalled = true
      return []
    },
  })

  const code = await install(
    options({ directory: dir, yes: true, tools: 'claude-code' }),
    makeDeps({ prompts, skillsCli: cli, bmadScripts: scripts, cwd: dir, runner }),
  )

  assert.equal(code, 0)
  assert.equal(migrationsCalled, false)
  assert.equal(only(requests).length, 3)
  assert.ok(said.warns.includes(messages.uvMissing.replace('{installCommand}', uvInstallCommand(messages))))
  const summary = said.notes.at(-1) ?? ''
  assert.ok(summary.startsWith(messages.summaryTitle))
  assert.ok(summary.includes('Core Tools, Method'))
  assert.ok(summary.includes('bmad setup'))
})

test('interactive install in a v6-only project warns and asks to confirm before upgrading', async (t) => {
  const dir = await tempDir(t)
  await mkdir(join(dir, '_bmad', '_config'), { recursive: true })
  await writeFile(join(dir, '_bmad', '_config', 'manifest.yaml'), 'modules: []\n')

  const declined = fakePrompts({ confirm: (/** @type {string} */ question) => question !== messages.legacyUpgradeConfirm })
  const declinedCli = fakeSkillsCli({ lists: [[]] })
  const { scripts } = fakeBmadScripts({ statuses: [statusOf()] })
  await assert.rejects(
    () => install(options({ directory: dir }), makeDeps({ prompts: declined.prompts, skillsCli: declinedCli.cli, bmadScripts: scripts, cwd: dir })),
    Cancelled,
  )
  assert.ok(declined.said.warns.includes(messages.legacyManifest))
  assert.ok(declined.confirmations.some((entry) => entry.message === messages.legacyUpgradeConfirm && entry.initial === false))
  assert.equal(only(declinedCli.requests).length, 0)

  const accepted = fakePrompts({ confirm: true, modules: ['method'] })
  const acceptedCli = fakeSkillsCli({ lists: [[], RECORDS.map(listed)] })
  const code = await install(
    options({ directory: dir }),
    makeDeps({ prompts: accepted.prompts, skillsCli: acceptedCli.cli, bmadScripts: fakeBmadScripts({ statuses: [statusOf()] }).scripts, cwd: dir }),
  )
  assert.equal(code, 0)
  assert.ok(accepted.confirmations.some((entry) => entry.message === messages.legacyUpgradeConfirm && entry.initial === false))
  assert.equal(only(acceptedCli.requests).length, 2)
})

test('headless install in a v6-only project warns without confirming and proceeds', async (t) => {
  const dir = await tempDir(t)
  await mkdir(join(dir, '_bmad', '_config'), { recursive: true })
  await writeFile(join(dir, '_bmad', '_config', 'manifest.yaml'), 'modules: []\n')

  const { prompts, asked, said } = fakePrompts()
  const { cli, requests } = fakeSkillsCli({ lists: [[], RECORDS.map(listed)] })
  const code = await install(
    options({ directory: dir, yes: true, tools: 'claude-code' }),
    makeDeps({ prompts, skillsCli: cli, bmadScripts: fakeBmadScripts({ statuses: [statusOf()] }).scripts, cwd: dir }),
  )

  assert.equal(code, 0)
  assert.ok(said.warns.includes(messages.legacyManifest))
  assert.equal(asked.includes('confirm'), false)
  assert.equal(only(requests).length, 3)
})

test('interactive install with both v7 skills and a legacy manifest does not ask legacyUpgradeConfirm', async (t) => {
  const dir = await tempDir(t)
  await mkdir(join(dir, '_bmad', '_config'), { recursive: true })
  await writeFile(join(dir, '_bmad', '_config', 'manifest.yaml'), 'modules: []\n')

  const { prompts, asked, said, confirmations } = fakePrompts({ existing: 'update' })
  const { cli } = fakeSkillsCli({ lists: [[listed('bmad'), listed('bmod-method')]] })
  const code = await install(
    options({ directory: dir }),
    makeDeps({ prompts, skillsCli: cli, bmadScripts: fakeBmadScripts({ statuses: [statusOf(), statusOf()] }).scripts, cwd: dir }),
  )

  assert.equal(code, 0)
  assert.ok(said.warns.includes(messages.legacyManifest))
  assert.ok(asked.includes('existing'))
  assert.equal(confirmations.some((entry) => entry.message === messages.legacyUpgradeConfirm), false)
})

test('interactive clean install asks starPrompt defaulting false and prints starThanks when accepted', async (t) => {
  const dir = await tempDir(t)
  const { prompts, said, confirmations } = fakePrompts()
  const { cli } = fakeSkillsCli({ lists: [[], RECORDS.map(listed)] })
  const { scripts } = fakeBmadScripts({ statuses: [statusOf(), statusOf()] })

  const code = await install(
    options({ directory: dir, tools: 'claude-code' }),
    makeDeps({ prompts, skillsCli: cli, bmadScripts: scripts, cwd: dir }),
  )

  assert.equal(code, 0)
  assert.ok(confirmations.some((entry) => entry.message === messages.starPrompt && entry.initial === false))
  assert.ok(said.plain.includes(messages.starThanks))
  assert.ok(messages.starThanks.includes('https://github.com/bmad-code-org/BMAD-METHOD'))
  assert.ok(messages.starThanks.includes('top-right'))
})

test('interactive clean install skips starThanks when starPrompt is declined or cancelled', async (t) => {
  const dir = await tempDir(t)
  const declined = fakePrompts({
    confirm: (/** @type {string} */ question) => question !== messages.starPrompt,
  })
  const declinedCli = fakeSkillsCli({ lists: [[], RECORDS.map(listed)] })
  const declinedCode = await install(
    options({ directory: dir, tools: 'claude-code' }),
    makeDeps({ prompts: declined.prompts, skillsCli: declinedCli.cli, bmadScripts: fakeBmadScripts({ statuses: [statusOf(), statusOf()] }).scripts, cwd: dir }),
  )
  assert.equal(declinedCode, 0)
  assert.ok(declined.confirmations.some((entry) => entry.message === messages.starPrompt && entry.initial === false))
  assert.equal(declined.said.plain.includes(messages.starThanks), false)

  const cancelled = fakePrompts({
    confirm: (/** @type {string} */ question) => {
      if (question === messages.starPrompt) throw new Cancelled()
      return true
    },
  })
  const cancelledCli = fakeSkillsCli({ lists: [[], RECORDS.map(listed)] })
  const cancelledCode = await install(
    options({ directory: dir, tools: 'claude-code' }),
    makeDeps({ prompts: cancelled.prompts, skillsCli: cancelledCli.cli, bmadScripts: fakeBmadScripts({ statuses: [statusOf(), statusOf()] }).scripts, cwd: dir }),
  )
  assert.equal(cancelledCode, 0)
  assert.equal(cancelled.said.plain.includes(messages.starThanks), false)
})

test('headless install and quick update never ask starPrompt', async (t) => {
  const dir = await tempDir(t)
  const headless = fakePrompts()
  const headlessCli = fakeSkillsCli({ lists: [[], RECORDS.map(listed)] })
  const headlessCode = await install(
    options({ directory: dir, yes: true, tools: 'claude-code' }),
    makeDeps({ prompts: headless.prompts, skillsCli: headlessCli.cli, bmadScripts: fakeBmadScripts({ statuses: [statusOf(), statusOf()] }).scripts, cwd: dir }),
  )
  assert.equal(headlessCode, 0)
  assert.equal(headless.confirmations.some((entry) => entry.message === messages.starPrompt), false)
  assert.equal(headless.said.plain.includes(messages.starThanks), false)

  const updated = fakePrompts({ existing: 'update' })
  const updatedCli = fakeSkillsCli({ lists: [[listed('bmad'), listed('bmod-method')]] })
  const updatedCode = await install(
    options({ directory: dir }),
    makeDeps({ prompts: updated.prompts, skillsCli: updatedCli.cli, bmadScripts: fakeBmadScripts({ statuses: [statusOf(), statusOf()] }).scripts, cwd: dir }),
  )
  assert.equal(updatedCode, 0)
  assert.equal(updated.confirmations.some((entry) => entry.message === messages.starPrompt), false)
  assert.equal(updated.said.plain.includes(messages.starThanks), false)
})

test('interactive install skips starPrompt when the final report is unsuccessful', async (t) => {
  const dir = await tempDir(t)
  const { prompts, said, confirmations } = fakePrompts()
  const { cli } = fakeSkillsCli({ lists: [[], RECORDS.map(listed)] })
  const incomplete = statusOf({ current: false, next: 'npx skills update' })
  const { scripts } = fakeBmadScripts({ statuses: [incomplete, incomplete] })

  const code = await install(
    options({ directory: dir, tools: 'claude-code' }),
    makeDeps({ prompts, skillsCli: cli, bmadScripts: scripts, cwd: dir }),
  )

  assert.equal(code, 1)
  assert.equal(confirmations.some((entry) => entry.message === messages.starPrompt), false)
  assert.equal(said.plain.includes(messages.starThanks), false)
})
