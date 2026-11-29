import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PassThrough } from 'node:stream'
import { stripVTControlCharacters } from 'node:util'
import { loadMessages } from '../src/messages.js'
import { loadModules } from '../src/modules.js'
import { loadAgents } from '../src/agents.js'
import { agentPicker, modulePicker, reconcileModuleSelection, requiredByNames, showIntro } from '../src/prompts.js'

/** @typedef {import('../src/modules.js').ModuleDefinition} ModuleDefinition */

const messages = await loadMessages()
const modules = await loadModules()

/** @param {string} code @returns {ModuleDefinition} */
function must(code) {
  const module = modules.find((entry) => entry.code === code)
  assert.ok(module, `expected module ${code}`)
  return module
}

const method = must('method')
const fresh = { installedCodes: /** @type {string[]} */ ([]), installedVersions: {} }

test('the module picker hides the always modules and keeps Order 3', () => {
  const picker = modulePicker(messages, modules, fresh)
  assert.deepEqual(picker.options.map((option) => option.value), ['method', 'toolsmith', 'tea', 'bmad-loop', 'creative', 'founder'])
  assert.equal(picker.options.some((option) => option.value === 'core-tools'), false)
})

test('a fresh install arrives with the default modules ticked and empty version tags', () => {
  const picker = modulePicker(messages, modules, fresh)
  assert.deepEqual(picker.initialValues, ['method', 'toolsmith'])
  assert.equal(picker.options[0].label, 'BMad Method')
  assert.equal(picker.options[0].tag, '')
  assert.equal(picker.options[0].hint, method.description)
})

test('an existing install ticks what is installed and sets its version tag', () => {
  const picker = modulePicker(messages, modules, {
    installedCodes: ['core-tools', 'founder'],
    installedVersions: { founder: '6.13.0-next' },
  })

  assert.deepEqual(picker.initialValues, ['founder'])
  assert.equal(picker.options[0].label, 'BMad Method')
  assert.equal(picker.options[0].tag, '')
  assert.equal(picker.options.find((option) => option.value === 'founder')?.tag, 'v6.13.0-next')
})

test('an installed module with no known version gets the plain installed tag', () => {
  const picker = modulePicker(messages, modules, { installedCodes: ['method'], installedVersions: {} })
  assert.equal(picker.options[0].label, 'BMad Method')
  assert.equal(picker.options[0].tag, messages.installedTagNoVersion)
  assert.deepEqual(picker.initialValues, ['method'])
})

test('reconcileModuleSelection auto-selects required modules and locks them while dependents stay ticked', () => {
  const { options } = modulePicker(messages, modules, fresh)

  const addedLoop = reconcileModuleSelection(['toolsmith'], ['toolsmith', 'bmad-loop'], options, messages)
  assert.deepEqual(addedLoop.values, ['method', 'toolsmith', 'bmad-loop'])
  assert.ok(addedLoop.notice.includes('Auto-selected BMad Method'))
  assert.deepEqual(requiredByNames(addedLoop.values, options).get('method'), ['BMad Loop'])

  const triedUntickMethod = reconcileModuleSelection(addedLoop.values, ['toolsmith', 'bmad-loop'], options, messages)
  assert.deepEqual(triedUntickMethod.values, ['method', 'toolsmith', 'bmad-loop'])
  assert.ok(triedUntickMethod.notice.includes('BMad Method stays selected'))

  const addedBoth = reconcileModuleSelection(addedLoop.values, ['method', 'toolsmith', 'tea', 'bmad-loop'], options, messages)
  assert.deepEqual(requiredByNames(addedBoth.values, options).get('method'), ['BMad Test Architect', 'BMad Loop'])

  const untickedLoopOnly = reconcileModuleSelection(addedBoth.values, ['method', 'toolsmith', 'tea'], options, messages)
  assert.deepEqual(requiredByNames(untickedLoopOnly.values, options).get('method'), ['BMad Test Architect'])
  const stillLockedByTea = reconcileModuleSelection(untickedLoopOnly.values, ['toolsmith', 'tea'], options, messages)
  assert.deepEqual(stillLockedByTea.values, ['method', 'toolsmith', 'tea'])
  assert.ok(stillLockedByTea.notice.includes('BMad Test Architect'))

  const untickedLoop = reconcileModuleSelection(triedUntickMethod.values, ['method', 'toolsmith'], options, messages)
  assert.deepEqual(untickedLoop.values, ['method', 'toolsmith'])
  assert.equal(untickedLoop.notice, '')
  assert.equal(requiredByNames(untickedLoop.values, options).get('method'), undefined)

  const clearedAll = reconcileModuleSelection(['method', 'toolsmith', 'bmad-loop'], [], options, messages)
  assert.deepEqual(clearedAll.values, [])
  assert.equal(clearedAll.notice, '')
})

test('the agent picker lists every agent by name, preselected first, then alphabetically', async () => {
  const agents = await loadAgents()
  const picker = agentPicker(agents, { initial: ['cursor', 'augment'] })
  const values = picker.options.map((option) => option.value)
  const rest = agents
    .filter((agent) => !['universal', 'cursor', 'augment'].includes(agent.id))
    .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()))
    .map((agent) => agent.id)

  assert.deepEqual(values, ['augment', 'cursor', ...rest])
  assert.ok(values.indexOf('cline') < values.indexOf('bob') && values.indexOf('bob') < values.indexOf('openclaw'), 'IBM Bob and OpenClaw sort by name')
  assert.ok(values.includes('codex') && values.includes('gemini-cli'))
  assert.equal(values.includes('universal'), false)
  assert.equal(values.length, agents.length - 1)
  assert.deepEqual(picker.initialValues, ['cursor', 'augment'])
  assert.equal(picker.options[1].label, 'Cursor')
  assert.equal(picker.options[1].hint, '.agents/skills')
  assert.equal(picker.options[0].label, 'Augment')
})

test('a project holding the old suite has Creative ticked', () => {
  const picker = modulePicker(messages, modules, { installedCodes: ['core-tools', 'cis'], installedVersions: { cis: '0.4.0' } })
  assert.deepEqual(picker.initialValues, ['creative'])
})

/** @param {number} columns */
function renderIntro(columns) {
  const out = /** @type {PassThrough & { columns?: number }} */ (new PassThrough())
  out.columns = columns
  let raw = ''
  out.on('data', (chunk) => {
    raw += chunk.toString()
  })
  showIntro(messages, out)
  return stripVTControlCharacters(raw)
}

test('showIntro renders the wide lockup with symmetric padding and the V7 pill', () => {
  const rendered = renderIntro(120)
  const lines = rendered.trimEnd().split('\n')
  const boxLines = lines.slice(0, -1)
  const pillLine = lines.at(-1) ?? ''

  assert.equal([...boxLines[0]].length, 116)
  for (const line of boxLines) {
    assert.equal([...line].length, 116)
  }

  // Row 3 (rows[1]) is the first mark + wordmark row: 3 outer spaces + 1 tile margin = 4 leading spaces, and 3 trailing spaces after the 80-col wordmark.
  const firstLogoInner = [...boxLines[3]].slice(1, -1).join('')
  assert.equal((firstLogoInner.match(/^ */)?.[0] ?? '').length, 4)
  assert.equal((firstLogoInner.match(/ *$/)?.[0] ?? '').length, 3)

  assert.ok(rendered.includes(messages.eyebrow))
  for (const line of messages.intro.split('\n')) assert.ok(rendered.includes(line))
  assert.ok(rendered.includes(messages.credit))
  assert.ok(pillLine.includes('BMad Installer V7'))
})

test('showIntro renders the 78-column stacked BMad / Method box on an 80-column terminal', () => {
  const rendered = renderIntro(80)
  const lines = rendered.trimEnd().split('\n')
  const boxLines = lines.slice(0, -1)
  const pillLine = lines.at(-1) ?? ''

  assert.equal([...boxLines[0]].length, 78)
  for (const line of boxLines) {
    assert.equal([...line].length, 78)
  }

  // Row 8 is the first Method row (24-col tile + 2-col gap + 46-col Method = 72 cols): 2 outer spaces + 1 tile margin = 3 left, 2 right.
  const methodInner = [...boxLines[8]].slice(1, -1).join('')
  assert.equal((methodInner.match(/^ */)?.[0] ?? '').length, 3)
  assert.equal((methodInner.match(/ *$/)?.[0] ?? '').length, 2)

  assert.ok(rendered.includes(messages.eyebrow))
  for (const line of messages.intro.split('\n')) assert.ok(rendered.includes(line))
  assert.ok(rendered.includes(messages.credit))
  assert.ok(pillLine.includes('BMad Installer V7'))
})

test('showIntro falls back to the guide-rail intro below 78 columns', () => {
  const rendered = renderIntro(60)
  assert.equal(rendered.includes('████████▄'), false)
  assert.ok(rendered.includes('BMad Installer V7'))
  assert.ok(rendered.includes(messages.eyebrow))
  for (const line of messages.intro.split('\n')) assert.ok(rendered.includes(line))
  assert.ok(rendered.includes(messages.credit))
})
