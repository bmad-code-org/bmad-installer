import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PassThrough } from 'node:stream'
import { stripVTControlCharacters } from 'node:util'
import stringWidth from 'string-width'
import { loadMessages } from '../src/messages.js'
import { loadModules } from '../src/modules.js'
import { loadAgents } from '../src/agents.js'
import {
  Cancelled,
  agentPicker,
  chooseModules,
  colorLevel,
  createStyler,
  modulePicker,
  padEndWidth,
  reconcileModuleSelection,
  requiredByNames,
  showIntro,
  showNote,
  wrapText,
} from '../src/prompts.js'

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

  // L5: inverting from [method, toolsmith] to [tea, bmad-loop, creative, founder] names both TEA and Loop as triggers.
  const inverted = reconcileModuleSelection(['method', 'toolsmith'], ['tea', 'bmad-loop', 'creative', 'founder'], options, messages)
  assert.deepEqual(inverted.values, ['method', 'tea', 'bmad-loop', 'creative', 'founder'])
  assert.ok(inverted.notice.includes('BMad Test Architect, BMad Loop'), inverted.notice)

  // L4: a hidden/always module in requires is ignored so it never triggers a phantom notice.
  const withAlwaysDep = options.map((opt) => (opt.value === 'founder' ? { ...opt, requires: ['core-tools'] } : opt))
  const pickedFounder = reconcileModuleSelection([], ['founder'], withAlwaysDep, messages)
  assert.deepEqual(pickedFounder.values, ['founder'])
  assert.equal(pickedFounder.notice, '')
})

test('a TEA-only existing install pre-ticks BMad Method and records the initial notice', () => {
  const picker = modulePicker(messages, modules, {
    installedCodes: ['core-tools', 'tea'],
    installedVersions: { tea: '4.6.2' },
  })
  assert.deepEqual(picker.initialValues, ['method', 'tea'])
  assert.ok(picker.initialNotice.includes('Auto-selected BMad Method'))
  assert.ok(picker.initialNotice.includes('BMad Test Architect'))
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

test('showIntro falls back to the guide-rail intro below 78 columns and wraps within the terminal width', () => {
  const rendered = renderIntro(60)
  assert.equal(rendered.includes('████████▄'), false)
  assert.ok(rendered.includes('BMad Installer V7'))
  assert.ok(rendered.includes('BMad Agent as Chief of Staff'))
  assert.ok(rendered.includes('https://docs.bmad-method.org'))
  for (const line of rendered.trimEnd().split('\n')) {
    assert.ok([...line].length <= 60, `line exceeds 60 cols (${[...line].length}): ${line}`)
  }
})

test('showIntro switches cleanly at the 77/78 and 115/116 column boundaries', () => {
  assert.equal(renderIntro(77).includes('████████▄'), false)
  const at78 = renderIntro(78).trimEnd().split('\n')
  assert.equal([...at78[0]].length, 78)

  const at115 = renderIntro(115).trimEnd().split('\n')
  assert.equal([...at115[0]].length, 78)
  const at116 = renderIntro(116).trimEnd().split('\n')
  assert.equal([...at116[0]].length, 116)
})

/** @template T @param {() => T} fn @returns {T} */
function withoutColorEnv(fn) {
  const saved = {
    FORCE_COLOR: process.env.FORCE_COLOR,
    NO_COLOR: process.env.NO_COLOR,
    NODE_DISABLE_COLORS: process.env.NODE_DISABLE_COLORS,
    COLORTERM: process.env.COLORTERM,
  }
  delete process.env.FORCE_COLOR
  delete process.env.NO_COLOR
  delete process.env.NODE_DISABLE_COLORS
  delete process.env.COLORTERM
  try {
    return fn()
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
  }
}

test('colorLevel and showIntro adapt across none, 16-colour, 256-colour, and 24-bit truecolor streams', () => withoutColorEnv(() => {
  const plain = /** @type {PassThrough & { columns?: number }} */ (new PassThrough())
  plain.columns = 120
  let plainRaw = ''
  plain.on('data', (c) => { plainRaw += c.toString() })
  assert.equal(colorLevel(plain), 0)
  showIntro(messages, plain)
  assert.equal(plainRaw.includes('38;2;'), false)
  assert.equal(plainRaw.includes('38;5;'), false)

  const ansi16 = /** @type {PassThrough & { columns?: number, hasColors?: (count?: number) => boolean }} */ (new PassThrough())
  ansi16.columns = 120
  ansi16.hasColors = (count) => !count || count <= 16
  let ansiRaw = ''
  ansi16.on('data', (c) => { ansiRaw += c.toString() })
  assert.equal(colorLevel(ansi16), 1)
  showIntro(messages, ansi16)
  assert.equal(ansiRaw.includes('38;2;'), false)
  assert.equal(ansiRaw.includes('38;5;'), false)
  assert.match(ansiRaw, /\x1b\[\d+m/)

  const ansi256 = /** @type {PassThrough & { columns?: number, hasColors?: (count?: number) => boolean }} */ (new PassThrough())
  ansi256.columns = 120
  ansi256.hasColors = (count) => !count || count <= 256
  let ansi256Raw = ''
  ansi256.on('data', (c) => { ansi256Raw += c.toString() })
  assert.equal(colorLevel(ansi256), 2)
  showIntro(messages, ansi256)
  assert.equal(ansi256Raw.includes('38;2;'), false)
  assert.ok(ansi256Raw.includes('48;5;'))
  assert.ok(ansi256Raw.includes('38;5;'))

  const truecolor = /** @type {PassThrough & { columns?: number, hasColors?: (count?: number) => boolean }} */ (new PassThrough())
  truecolor.columns = 120
  truecolor.hasColors = () => true
  let tcRaw = ''
  truecolor.on('data', (c) => { tcRaw += c.toString() })
  assert.equal(colorLevel(truecolor), 3)
  showIntro(messages, truecolor)
  assert.ok(tcRaw.includes('48;2;29;55;122'))
  assert.ok(tcRaw.includes('38;2;147;180;255'))
}))

test('colorLevel honours FORCE_COLOR, NO_COLOR, and NODE_DISABLE_COLORS accurately', () => withoutColorEnv(() => {
  const truecolor = /** @type {PassThrough & { hasColors?: () => boolean }} */ (new PassThrough())
  truecolor.hasColors = () => true
  const plain = new PassThrough()

  // FORCE_COLOR=1 must NOT be promoted to truecolor even when COLORTERM=truecolor
  process.env.COLORTERM = 'truecolor'
  process.env.FORCE_COLOR = '1'
  assert.equal(colorLevel(truecolor), 1)
  assert.equal(colorLevel(plain), 1)

  // FORCE_COLOR=2 enables 256-color mode
  process.env.FORCE_COLOR = '2'
  assert.equal(colorLevel(plain), 2)

  // FORCE_COLOR=3 enables 24-bit truecolor
  process.env.FORCE_COLOR = '3'
  assert.equal(colorLevel(plain), 3)

  // FORCE_COLOR=0 and FORCE_COLOR=false disable color even on a truecolor stream
  process.env.FORCE_COLOR = '0'
  assert.equal(colorLevel(truecolor), 0)
  process.env.FORCE_COLOR = 'false'
  assert.equal(colorLevel(truecolor), 0)

  // NO_COLOR disables color when non-empty; empty string does not disable color
  delete process.env.FORCE_COLOR
  process.env.NO_COLOR = '1'
  assert.equal(colorLevel(truecolor), 0)
  process.env.NO_COLOR = ''
  assert.equal(colorLevel(truecolor), 3)

  // NODE_DISABLE_COLORS disables color
  delete process.env.NO_COLOR
  process.env.NODE_DISABLE_COLORS = '1'
  assert.equal(colorLevel(truecolor), 0)
}))

test('chalk styling preserves outer styles across nested resets', () => withoutColorEnv(() => {
  const truecolor = /** @type {PassThrough & { columns?: number, hasColors?: () => boolean }} */ (new PassThrough())
  truecolor.columns = 100
  truecolor.hasColors = () => true
  const c = createStyler(truecolor)

  // Nested dim inside bold re-opens bold after inner \x1b[22m reset
  const nested = c.bold(`before ${c.dim('inner')} after`)
  assert.ok(nested.includes('\x1b[22m\x1b[1m after'), `expected bold re-open after dim reset: ${JSON.stringify(nested)}`)

  // showNote accent block containing a dim span re-opens bold after inner reset
  let raw = ''
  truecolor.on('data', (chunk) => { raw += chunk.toString() })
  showNote(`Top\n\nRun ${c.dim('npx')} now`, 'Summary', { accentAfterBlank: true, output: truecolor })
  assert.ok(raw.includes('\x1b[22m\x1b[1m now'), `expected bold re-open inside showNote: ${JSON.stringify(raw)}`)
}))

test('wrapText and padEndWidth handle narrow widths, long URLs, ANSI codes, and emoji/CJK/combining marks', () => withoutColorEnv(() => {
  const longUrl = 'Visit https://docs.bmad-method.org/guides/getting-started/installation-walkthrough today'
  const wrappedUrl = wrapText(longUrl, 24)
  for (const line of wrappedUrl.split('\n')) {
    assert.ok(stringWidth(line) <= 24, `URL line exceeded 24 cols (${stringWidth(line)}): ${line}`)
  }

  // Narrow terminal showIntro hard-wraps long URLs so lines stay within terminal width
  const narrow = renderIntro(25)
  for (const line of narrow.trimEnd().split('\n')) {
    assert.ok(stringWidth(line) <= 25, `narrow intro exceeded 25 cols (${stringWidth(line)}): ${line}`)
  }

  // ANSI-styled text wraps without counting escape sequences toward column width
  const truecolor = /** @type {PassThrough & { hasColors?: () => boolean }} */ (new PassThrough())
  truecolor.hasColors = () => true
  const c = createStyler(truecolor)
  const styled = c.rgb(147, 180, 255)('alpha beta gamma delta epsilon')
  const wrappedStyled = wrapText(styled, 12)
  const styledLines = wrappedStyled.split('\n')
  assert.ok(styledLines.length >= 3)
  for (const line of styledLines) {
    assert.ok(stringWidth(line) <= 12, `styled line exceeded 12 cols: ${line}`)
    assert.ok(line.includes('\x1b[38;2;147;180;255m'), `wrapped line lost ANSI colour: ${JSON.stringify(line)}`)
  }

  // Emoji (width 2), CJK (width 2 each), and combining marks (width 1) pad to exact visual columns
  assert.equal(stringWidth(padEndWidth('🚀 BMad', 10)), 10)
  assert.equal(stringWidth(padEndWidth('日本語', 10)), 10)
  assert.equal(stringWidth(padEndWidth('cafe\u0301', 10)), 10)
  assert.equal(stringWidth(padEndWidth(c.cyan('hi'), 6)), 6)
}))

test('showNote keeps ordinary notes unstyled and highlights only the post-blank block when asked', () => withoutColorEnv(() => {
  const outPlain = /** @type {PassThrough & { columns?: number, hasColors?: () => boolean }} */ (new PassThrough())
  outPlain.columns = 100
  outPlain.hasColors = () => true
  let normalRaw = ''
  outPlain.on('data', (c) => { normalRaw += c.toString() })
  showNote('Everything is set up.\nBMad Method 7.0.0', 'BMad install', { output: outPlain })
  assert.equal(normalRaw.includes('\x1b[2mEverything is set up.'), false)
  assert.equal(normalRaw.includes('38;2;147;180;255'), false)

  const outSummary = /** @type {PassThrough & { columns?: number, hasColors?: () => boolean }} */ (new PassThrough())
  outSummary.columns = 100
  outSummary.hasColors = () => true
  let summaryRaw = ''
  outSummary.on('data', (c) => { summaryRaw += c.toString() })
  showNote('Project   /demo\nModules   Method\n\nNext      Start agent', 'BMad is installed', { accentAfterBlank: true, output: outSummary })
  assert.equal(summaryRaw.includes('38;2;147;180;255mProject'), false)
  assert.ok(summaryRaw.includes('38;2;147;180;255mNext      Start agent'))
}))

test('chooseModules shows a plain-text cursor, does not wrap early with colour, and enforces live dependencies', async () => {
  const input = new PassThrough()
  const output = /** @type {PassThrough & { columns?: number, hasColors?: () => boolean }} */ (new PassThrough())
  output.columns = 105
  /** @type {string[]} */
  const frames = []
  output.on('data', (chunk) => frames.push(chunk.toString()))

  const pending = chooseModules(messages, modules, fresh, { input, output })
  await new Promise((r) => setImmediate(r))
  const firstFrame = stripVTControlCharacters(frames.join(''))
  assert.match(firstFrame, /[›>] [◼◻+] BMad Method/)
  assert.match(firstFrame, /  [◼◻+] BMad Toolsmith/)

  // Untick Method (space), move down 3 rows to BMad Loop, tick Loop (space) -> Method auto-ticks!
  input.write(' ')
  input.write('\x1b[B\x1b[B\x1b[B')
  const beforeLoop = frames.length
  input.write(' ')
  await new Promise((r) => setImmediate(r))
  const afterLoopFrame = stripVTControlCharacters(frames.slice(beforeLoop).join(''))
  assert.ok(afterLoopFrame.includes('Auto-selected BMad Method'))
  assert.match(afterLoopFrame, /[›>] [◼+] BMad Loop/)

  input.write('\r')
  const picked = await pending
  assert.deepEqual(picked, ['method', 'toolsmith', 'bmad-loop'])

  // With colour enabled at 105 cols, none of the 6 module rows prematurely wrap onto an unindented continuation line.
  const colorInput = new PassThrough()
  const colorOut = /** @type {PassThrough & { columns?: number, hasColors?: () => boolean }} */ (new PassThrough())
  colorOut.columns = 105
  colorOut.hasColors = () => true
  let colorBuf = ''
  colorOut.on('data', (c) => { colorBuf += c.toString() })
  const colorPending = chooseModules(messages, modules, fresh, { input: colorInput, output: colorOut })
  await new Promise((r) => setImmediate(r))
  const strippedLines = stripVTControlCharacters(colorBuf).split('\n')
  const toolsmithLine = strippedLines.find((line) => line.includes('BMad Toolsmith')) ?? ''
  assert.ok(toolsmithLine.includes('with evals'), `Toolsmith wrapped early at 105 cols: ${toolsmithLine}`)
  // Press 'a' twice to select all then clear all, then Enter -> []
  colorInput.write('aa\r')
  assert.deepEqual(await colorPending, [])

  // Esc cancels with Cancelled
  const escInput = new PassThrough()
  const escOut = /** @type {PassThrough & { columns?: number }} */ (new PassThrough())
  escOut.columns = 105
  const escPending = chooseModules(messages, modules, fresh, { input: escInput, output: escOut })
  await new Promise((r) => setImmediate(r))
  escInput.write('\x1b')
  await assert.rejects(escPending, Cancelled)
})
