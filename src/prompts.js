import { stripVTControlCharacters, styleText } from 'node:util'
import { MultiSelectPrompt } from '@clack/core'
import {
  MULTISELECT_INSTRUCTIONS,
  S_BAR,
  S_CHECKBOX_ACTIVE,
  S_CHECKBOX_INACTIVE,
  S_CHECKBOX_SELECTED,
  autocompleteMultiselect,
  box,
  cancel,
  confirm as confirmPrompt,
  formatInstructionFooter,
  intro,
  isCancel,
  limitOptions,
  log,
  note,
  outro,
  select,
  spinner,
  symbol,
  symbolBar,
  text,
  unicodeOr,
} from '@clack/prompts'
import { UNIVERSAL_AGENT } from './agents.js'
import { message } from './messages.js'
import { stripBrandPrefix } from './report.js'

const WIDE_LOGO_COLUMNS = 116
const NARROW_LOGO_COLUMNS = 78
const BA_SPLIT_COLUMN = 11
const POINTER_ACTIVE = unicodeOr('›', '>')

const TILE_COBALT = /** @type {const} */ ([29, 55, 122])
const LOGO_WHITE = /** @type {const} */ ([255, 255, 255])
const ACCENT_PERIWINKLE = /** @type {const} */ ([147, 180, 255])
const BOX_SLATE = /** @type {const} */ ([56, 67, 87])

/** @typedef {readonly [number, number, number]} Rgb */
/** @typedef {Parameters<typeof styleText>[0]} StyleFormat */
/** @typedef {'none' | 'ansi' | 'truecolor'} ColorLevel */
/** @typedef {import('node:stream').Writable & { columns?: number, hasColors?: (count?: number) => boolean }} PromptOutput */
/** @typedef {import('node:stream').Readable} PromptInput */
/** @typedef {import('./agents.js').Agent} Agent */
/** @typedef {import('./modules.js').ModuleDefinition} ModuleDefinition */
/** @typedef {{ value: string, label: string, hint: string }} PickerOption */
/** @typedef {PickerOption & { tag: string, requires: string[] }} ModulePickerOption */
/** @typedef {{ options: PickerOption[], initialValues: string[] }} Picker */
/** @typedef {{ options: ModulePickerOption[], initialValues: string[], initialNotice: string }} ModulePicker */

export class Cancelled extends Error {
  name = 'Cancelled'
}

/**
 * @template T
 * @param {T} value
 * @returns {Exclude<T, symbol>}
 */
function ensure(value) {
  if (isCancel(value)) throw new Cancelled()
  return /** @type {Exclude<T, symbol>} */ (/** @type {unknown} */ (value))
}

/**
 * Resolves colour capability from env overrides first, then the target output stream.
 * @param {PromptOutput} [output]
 * @returns {ColorLevel}
 */
export function colorLevel(output = process.stdout) {
  const { FORCE_COLOR, NO_COLOR, NODE_DISABLE_COLORS, COLORTERM } = process.env
  if (FORCE_COLOR !== undefined) {
    if (FORCE_COLOR === '0' || FORCE_COLOR === 'false') return 'none'
    if (FORCE_COLOR === '3') return 'truecolor'
    return COLORTERM === 'truecolor' || COLORTERM === '24bit' ? 'truecolor' : 'ansi'
  }
  if ((NO_COLOR !== undefined && NO_COLOR !== '') || (NODE_DISABLE_COLORS !== undefined && NODE_DISABLE_COLORS !== '')) {
    return 'none'
  }
  if (typeof output.hasColors === 'function') {
    if (output.hasColors(2 ** 24)) return 'truecolor'
    if (output.hasColors()) return 'ansi'
    return 'none'
  }
  return 'none'
}

/**
 * @param {StyleFormat} fmt
 * @param {string} str
 * @param {PromptOutput} [output]
 */
function tone(fmt, str, output = process.stdout) {
  return colorLevel(output) === 'none' ? str : styleText(fmt, str, { validateStream: false })
}

/**
 * 24-bit TrueColor styling on truecolor streams, falling back to 16-colour ANSI on older terminals
 * and plain text when colour is disabled (`NO_COLOR`, `FORCE_COLOR=0`, or non-TTY streams).
 * @param {string} str
 * @param {{ fg?: Rgb, bg?: Rgb, bold?: boolean, fallback?: StyleFormat }} codes
 * @param {PromptOutput} [output]
 */
function paint(str, { fg, bg, bold = false, fallback }, output = process.stdout) {
  const level = colorLevel(output)
  if (level === 'none') return str
  if (level === 'ansi') {
    const fmt = fallback ?? (bold ? 'bold' : undefined)
    return fmt ? styleText(fmt, str, { validateStream: false }) : str
  }
  const open = [
    ...(bold ? ['1'] : []),
    ...(fg ? [`38;2;${fg[0]};${fg[1]};${fg[2]}`] : []),
    ...(bg ? [`48;2;${bg[0]};${bg[1]};${bg[2]}`] : []),
  ]
  const close = [
    ...(bold ? ['22'] : []),
    ...(fg ? ['39'] : []),
    ...(bg ? ['49'] : []),
  ]
  return open.length > 0 ? `\x1b[${open.join(';')}m${str}\x1b[${close.join(';')}m` : str
}

/**
 * Word-wraps a plain line to `maxWidth` columns so narrow guide-rail fallbacks keep the rail intact.
 * @param {string} line
 * @param {number} maxWidth
 * @returns {string[]}
 */
function wrapPlain(line, maxWidth) {
  const words = line.split(' ')
  /** @type {string[]} */
  const out = []
  let current = ''
  for (const word of words) {
    if (!current) current = word
    else if ([...current].length + 1 + [...word].length <= maxWidth) current = `${current} ${word}`
    else {
      out.push(current)
      current = word
    }
  }
  if (current || out.length === 0) out.push(current)
  return out
}

/**
 * @param {Record<string, any>} messages
 * @param {PromptOutput} [output]
 */
export function showIntro(messages, output = process.stdout) {
  const columns = output.columns || 80
  if (columns >= NARROW_LOGO_COLUMNS) showLogo(messages, columns, output)
  intro(
    paint(` ${message(messages, 'title')} `, { fg: LOGO_WHITE, bg: TILE_COBALT, bold: true, fallback: ['bgBlue', 'whiteBright', 'bold'] }, output),
    { output },
  )
  if (columns < NARROW_LOGO_COLUMNS) {
    const maxWidth = Math.max(20, columns - 3)
    const eyebrowLines = wrapPlain(message(messages, 'eyebrow'), maxWidth)
      .map((line) => paint(line, { fg: ACCENT_PERIWINKLE, fallback: 'cyan' }, output))
    const introLines = message(messages, 'intro')
      .split('\n')
      .flatMap((line) => wrapPlain(line, maxWidth))
    const creditLines = wrapPlain(message(messages, 'credit'), maxWidth)
      .map((line) => tone('dim', line, output))
    log.message([...eyebrowLines, ...introLines, ...creditLines].join('\n'), { output })
  }
}

/**
 * @param {Record<string, any>} messages
 * @param {number} columns
 * @param {PromptOutput} output
 */
function showLogo(messages, columns, output) {
  const markLines = message(messages, 'logoMark').split('\n')
  const markWidth = Math.max(...markLines.map((line) => [...line].length))
  const tileWidth = markWidth + 2
  const blankTile = ' '.repeat(tileWidth)
  const tile = [
    { plain: blankTile, styled: paint(blankTile, { bg: TILE_COBALT, fallback: 'bgBlue' }, output) },
    ...markLines.map((line) => {
      const padded = [...`${line}${' '.repeat(markWidth - [...line].length)}`]
      const leftBa = ` ${padded.slice(0, BA_SPLIT_COLUMN).join('')}`
      const rightMd = `${padded.slice(BA_SPLIT_COLUMN).join('')} `
      return {
        plain: `${leftBa}${rightMd}`,
        styled:
          paint(leftBa, { fg: LOGO_WHITE, bg: TILE_COBALT, fallback: ['bgBlue', 'whiteBright'] }, output) +
          paint(rightMd, { fg: ACCENT_PERIWINKLE, bg: TILE_COBALT, fallback: ['bgBlue', 'cyanBright'] }, output),
      }
    }),
    { plain: blankTile, styled: paint(blankTile, { bg: TILE_COBALT, fallback: 'bgBlue' }, output) },
  ]

  const eyebrow = message(messages, 'eyebrow')
  const introLines = message(messages, 'intro').split('\n')
  const credit = message(messages, 'credit')
  const copyRows = [
    { plain: eyebrow, styled: paint(eyebrow, { fg: ACCENT_PERIWINKLE, fallback: 'cyan' }, output) },
    ...introLines.map((line) => ({ plain: line, styled: line })),
    { plain: '', styled: '' },
    { plain: credit, styled: tone('dim', credit, output) },
  ]

  const wide = columns >= WIDE_LOGO_COLUMNS
  /** @type {{ plain: string, styled: string }[]} */
  let rows
  if (wide) {
    const wordmark = message(messages, 'logoWide').split('\n')
    const rightRows = [
      ...wordmark.map((line) => ({
        plain: line,
        styled: paint(line, { fg: LOGO_WHITE, bold: true, fallback: ['whiteBright', 'bold'] }, output),
      })),
      { plain: '', styled: '' },
      ...copyRows,
    ]
    const count = Math.max(tile.length, rightRows.length)
    rows = Array.from({ length: count }, (_, i) => {
      const left = tile[i] ?? { plain: blankTile, styled: blankTile }
      const right = rightRows[i] ?? { plain: '', styled: '' }
      return right.plain
        ? { plain: `${left.plain}    ${right.plain}`, styled: `${left.styled}    ${right.styled}` }
        : left
    })
  } else {
    const narrowWordmark = message(messages, 'logoNarrow').split('\n')
    const count = Math.max(tile.length, narrowWordmark.length)
    const topRows = Array.from({ length: count }, (_, i) => {
      const left = tile[i] ?? { plain: blankTile, styled: blankTile }
      const word = narrowWordmark[i] ?? ''
      return word
        ? {
            plain: `${left.plain}  ${word}`,
            styled: `${left.styled}  ${paint(word, { fg: LOGO_WHITE, bold: true, fallback: ['whiteBright', 'bold'] }, output)}`,
          }
        : left
    })
    rows = [...topRows, { plain: '', styled: '' }, ...copyRows]
  }

  let width = Math.max(...rows.map((row) => [...row.plain].length))
  if (width % 2 !== 0) width += 1
  const body = ['', ...rows.map((row) => row.styled + ' '.repeat(width - [...row.plain].length)), ''].join('\n')
  box(body, '', {
    contentAlign: 'center',
    contentPadding: wide ? 3 : 2,
    width: 'auto',
    rounded: true,
    withGuide: false,
    formatBorder: (border) => paint(border, { fg: BOX_SLATE, fallback: 'gray' }, output),
    output,
  })
}

/**
 * Renders a Clack note box. When `accentAfterBlank` is set (used by the closing install/update
 * summary), the block after the blank separator line is highlighted without dimming other notes.
 * @param {string} body
 * @param {string} [title]
 * @param {{ accentAfterBlank?: boolean, output?: PromptOutput }} [options]
 */
export function showNote(body, title, options) {
  const output = options?.output ?? process.stdout
  let content = body
  if (options?.accentAfterBlank) {
    let afterBlank = false
    content = body
      .split('\n')
      .map((line) => {
        if (line === '') {
          afterBlank = true
          return ''
        }
        return afterBlank && line
          ? paint(line, { fg: ACCENT_PERIWINKLE, bold: true, fallback: ['cyan', 'bold'] }, output)
          : line
      })
      .join('\n')
  }
  note(content, title, { output })
}

/** @param {string} text */
export function say(text) {
  log.info(text)
}

/**
 * Plain lines on the guide bar, with no icon.
 * @param {string} text
 */
export function plain(text) {
  log.message(text)
}

/** @param {string} text */
export function warn(text) {
  log.warn(text)
}

/**
 * `cancel` puts the guide prefix in front of the first line only, and most stops here are
 * several lines, so the lines go through `log.error` and `cancel` just closes the guide.
 * @param {string} text
 */
export function fail(text) {
  log.error(text)
  cancel()
}

/**
 * Stopping clears the line: the report that follows says what happened. One spinner can carry
 * several steps with `update`, so a run leaves one blank line, not one per step.
 * @param {string} text
 * @returns {{ stop(): void, update(text: string): void }}
 */
export function startSpinner(text) {
  const active = spinner()
  active.start(text)
  return { stop: () => active.clear(), update: (next) => active.message(next) }
}

/**
 * @param {Record<string, any>} messages
 * @param {string} defaultDir
 * @returns {Promise<string>}
 */
export async function askDirectory(messages, defaultDir) {
  const answer = ensure(await text({
    message: message(messages, 'directoryPrompt'),
    placeholder: defaultDir,
    defaultValue: defaultDir,
  }))
  return answer.trim() === '' ? defaultDir : answer.trim()
}

/**
 * @param {string} question
 * @param {boolean} [initial]
 * @returns {Promise<boolean>}
 */
export async function confirm(question, initial = true) {
  return ensure(await confirmPrompt({ message: question, initialValue: initial }))
}

/**
 * @param {string} code
 * @param {Map<string, ModulePickerOption>} byCode
 * @returns {string[]}
 */
function dependenciesOf(code, byCode) {
  /** @type {Set<string>} */
  const seen = new Set()
  const queue = [...(byCode.get(code)?.requires ?? [])]
  while (queue.length > 0) {
    const next = queue.shift()
    if (!next || seen.has(next) || !byCode.has(next)) continue
    seen.add(next)
    queue.push(...(byCode.get(next)?.requires ?? []))
  }
  return [...seen]
}

/**
 * Maps each required module code to the display names of currently selected modules that depend on it.
 * @param {readonly string[]} selected
 * @param {readonly ModulePickerOption[]} shown
 * @returns {Map<string, string[]>}
 */
export function requiredByNames(selected, shown) {
  const byCode = new Map(shown.map((opt) => [opt.value, opt]))
  /** @type {Map<string, string[]>} */
  const map = new Map()
  for (const code of selected) {
    const owner = byCode.get(code)
    if (!owner) continue
    for (const dep of dependenciesOf(code, byCode)) {
      const list = map.get(dep) ?? []
      list.push(owner.label)
      map.set(dep, list)
    }
  }
  return map
}

/**
 * Keeps module dependencies selected as the user toggles checkboxes: ticking a module auto-selects
 * what it requires, and trying to untick a required module while its dependent stays ticked keeps
 * it selected with an inline explanation.
 * @param {readonly string[]} previous
 * @param {readonly string[]} next
 * @param {readonly ModulePickerOption[]} shown
 * @param {Record<string, any>} messages
 * @returns {{ values: string[], notice: string }}
 */
export function reconcileModuleSelection(previous, next, shown, messages) {
  const prevSet = new Set(previous)
  const nextSet = new Set(next)
  const byCode = new Map(shown.map((opt) => [opt.value, opt]))
  let notice = ''

  for (const opt of shown) {
    if (!prevSet.has(opt.value) || nextSet.has(opt.value)) continue
    const dependents = shown.filter(
      (other) => nextSet.has(other.value) && prevSet.has(other.value) && dependenciesOf(other.value, byCode).includes(opt.value),
    )
    if (dependents.length > 0) {
      nextSet.add(opt.value)
      notice = message(messages, 'moduleLockedBy', {
        module: opt.label,
        by: dependents.map((dep) => dep.label).join(', '),
      })
    }
  }

  /** @type {Set<string>} */
  const missing = new Set()
  for (const opt of shown) {
    if (!nextSet.has(opt.value)) continue
    for (const dep of dependenciesOf(opt.value, byCode)) {
      if (!nextSet.has(dep)) missing.add(dep)
    }
  }
  if (missing.size > 0) {
    for (const dep of missing) nextSet.add(dep)
    const pulled = shown.filter((opt) => missing.has(opt.value)).map((opt) => opt.label)
    const triggers = shown
      .filter((opt) => !missing.has(opt.value) && nextSet.has(opt.value) && dependenciesOf(opt.value, byCode).some((dep) => missing.has(dep)))
      .map((opt) => opt.label)
    notice = message(messages, 'moduleAutoSelected', {
      modules: pulled.join(', '),
      by: triggers.join(', '),
    })
  }

  return {
    values: shown.filter((opt) => nextSet.has(opt.value)).map((opt) => opt.value),
    notice,
  }
}

/**
 * @param {Record<string, any>} messages
 * @param {ModuleDefinition[]} modules
 * @param {{ installedCodes: string[], installedVersions: Record<string, string> }} options
 * @returns {ModulePicker}
 */
export function modulePicker(messages, modules, options) {
  const { installedCodes, installedVersions } = options
  const fresh = installedCodes.length === 0
  const shown = modules.filter((module) => !module.always)
  const pickerOptions = shown.map((module) => {
    const installed = installedCodes.includes(module.code)
    const version = installedVersions[module.code]
    const tag = installed
      ? (version ? message(messages, 'installedVersionTag', { version }) : message(messages, 'installedTagNoVersion'))
      : ''
    return {
      value: module.code,
      label: module.name,
      tag,
      hint: module.description,
      requires: module.requires ?? [],
    }
  })
  const rawInitial = shown
    .filter((module) => [module.code, ...(module.aliases ?? [])].some((code) => installedCodes.includes(code)) || (fresh && module.default))
    .map((module) => module.code)
  const reconciled = reconcileModuleSelection([], rawInitial, pickerOptions, messages)
  return {
    options: pickerOptions,
    initialValues: reconciled.values,
    initialNotice: reconciled.notice,
  }
}

/**
 * @param {Record<string, any>} messages
 * @param {ModuleDefinition[]} modules
 * @param {{ installedCodes: string[], installedVersions: Record<string, string> }} options
 * @param {{ input?: PromptInput, output?: PromptOutput }} [io]
 * @returns {Promise<string[]>}
 */
export async function chooseModules(messages, modules, options, io) {
  const input = io?.input ?? process.stdin
  const output = io?.output ?? process.stdout
  const picker = modulePicker(messages, modules, options)
  const nameWidth = Math.max(...picker.options.map((opt) => opt.label.length)) + 2
  const maxTag = Math.max(0, ...picker.options.map((opt) => opt.tag.length))
  const tagWidth = maxTag > 0 ? maxTag + 2 : 0
  const title = message(messages, 'modulesPrompt')

  let previous = [...picker.initialValues]
  let notice = picker.initialNotice

  const prompt = new MultiSelectPrompt({
    options: picker.options,
    initialValues: picker.initialValues,
    input,
    output,
    render() {
      const selected = this.value ?? []
      const header = `${tone('gray', S_BAR, output)}\n${symbol(this.state)}  ${title}\n`
      if (this.state === 'submit') {
        const picked = this.options
          .filter((opt) => selected.includes(opt.value))
          .map((opt) => tone('dim', opt.label, output))
          .join(tone('dim', ', ', output)) || tone('dim', message(messages, 'modulesNone'), output)
        return `${header}${tone('gray', S_BAR, output)}  ${picked}`
      }
      if (this.state === 'cancel') {
        const cancelled = this.options
          .filter((opt) => selected.includes(opt.value))
          .map((opt) => tone(['strikethrough', 'dim'], opt.label, output))
          .join(tone('dim', ', ', output))
        return cancelled
          ? `${header}${tone('gray', S_BAR, output)}  ${cancelled}\n${tone('gray', S_BAR, output)}`
          : `${header}${tone('gray', S_BAR, output)}`
      }

      const reqMap = requiredByNames(selected, this.options)
      const bar = `${symbolBar(this.state) ?? tone('cyan', S_BAR, output)}  `
      const footerLines = formatInstructionFooter(output, MULTISELECT_INSTRUCTIONS, true)
      const rows = limitOptions({
        output,
        options: this.options,
        cursor: this.cursor,
        columnPadding: stripVTControlCharacters(bar).length,
        rowPadding: header.split('\n').length + footerLines.length + (notice ? 2 : 1),
        style: (opt, active) => {
          const pointer = active ? paint(POINTER_ACTIVE, { fg: ACCENT_PERIWINKLE, fallback: 'cyan' }, output) : ' '
          const ticked = selected.includes(opt.value)
          const check = ticked
            ? tone('green', S_CHECKBOX_SELECTED, output)
            : active
              ? tone('cyan', S_CHECKBOX_ACTIVE, output)
              : tone('dim', S_CHECKBOX_INACTIVE, output)
          const paddedName = opt.label.padEnd(nameWidth)
          const name = active ? paddedName : ticked ? tone('white', paddedName, output) : tone('dim', paddedName, output)
          const tag = tagWidth > 0 ? paint(opt.tag.padEnd(tagWidth), { fg: ACCENT_PERIWINKLE, fallback: 'cyan' }, output) : ''
          const desc = tone('dim', opt.hint, output)
          const owners = reqMap.get(opt.value) ?? []
          const reqBadge = owners.length > 0
            ? `  ${tone('yellow', message(messages, 'moduleRequiredTag', { by: owners.map(stripBrandPrefix).join(', ') }), output)}`
            : ''
          return `${pointer} ${check} ${name}${tag}${desc}${reqBadge}`
        },
      })
      const noticeLine = notice ? `\n${bar}${tone('yellow', message(messages, 'moduleNotice', { notice }), output)}` : ''
      return `${header}${bar}${rows.join(`\n${bar}`)}${noticeLine}\n${footerLines.join('\n')}\n`
    },
  })

  prompt.on('key', () => {
    const next = reconcileModuleSelection(previous, prompt.value ?? [], picker.options, messages)
    prompt.value = next.values
    previous = [...next.values]
    notice = next.notice
  })

  return ensure(await prompt.prompt()) ?? []
}

/**
 * Every agent under its own name; the skills CLI writes `.agents/skills` once however many of the
 * agents that share it are picked. Preselected agents come first, then the rest by name.
 * Nothing is marked as installed: an agent's config folder often outlives the agent.
 * @param {Agent[]} agents
 * @param {{ initial: string[] }} options
 * @returns {Picker}
 */
export function agentPicker(agents, options) {
  const listed = agents
    .filter((agent) => agent.id !== UNIVERSAL_AGENT)
    .sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }))
  const ordered = [
    ...listed.filter((agent) => options.initial.includes(agent.id)),
    ...listed.filter((agent) => !options.initial.includes(agent.id)),
  ]
  return {
    options: ordered.map((agent) => ({ value: agent.id, label: agent.name, hint: agent.skillsDir })),
    initialValues: options.initial,
  }
}

/**
 * @param {Record<string, any>} messages
 * @param {Agent[]} agents
 * @param {{ initial: string[] }} options
 * @returns {Promise<string[]>}
 */
export async function chooseAgents(messages, agents, options) {
  const picker = agentPicker(agents, options)
  const search = Object.fromEntries(agents.map((agent) => [agent.id, `${agent.id} ${agent.name}`.toLowerCase()]))
  return ensure(await autocompleteMultiselect({
    message: message(messages, 'agentsPrompt'),
    placeholder: message(messages, 'agentsPlaceholder'),
    ...picker,
    filter: (query, option) => (search[option.value] ?? '').includes(query.trim().toLowerCase()),
    maxItems: 12,
    required: true,
  }))
}

/**
 * @param {Record<string, any>} messages
 * @returns {Promise<'modify' | 'update'>}
 */
export async function chooseExistingAction(messages) {
  /** @type {Array<{ value: 'modify' | 'update', label: string }>} */
  const options = [
    { value: 'modify', label: message(messages, 'existingInstallModify') },
    { value: 'update', label: message(messages, 'existingInstallUpdate') },
  ]
  return ensure(await select({ message: message(messages, 'existingInstallPrompt'), options }))
}

/** @param {string} text */
export function finish(text) {
  outro(text)
}
