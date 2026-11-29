import { styleText } from 'node:util'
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
} from '@clack/prompts'
import { UNIVERSAL_AGENT } from './agents.js'
import { message } from './messages.js'

const WIDE_LOGO_COLUMNS = 116
const NARROW_LOGO_COLUMNS = 78
const BA_SPLIT_COLUMN = 11

const TILE_COBALT = /** @type {const} */ ([29, 55, 122])
const LOGO_WHITE = /** @type {const} */ ([255, 255, 255])
const ACCENT_PERIWINKLE = /** @type {const} */ ([147, 180, 255])
const BOX_SLATE = /** @type {const} */ ([56, 67, 87])

/** @typedef {readonly [number, number, number]} Rgb */
/** @typedef {import('node:stream').Writable & { columns?: number }} PromptOutput */
/** @typedef {import('./agents.js').Agent} Agent */
/** @typedef {import('./modules.js').ModuleDefinition} ModuleDefinition */
/** @typedef {{ value: string, label: string, hint: string }} PickerOption */
/** @typedef {PickerOption & { tag: string, requires: string[] }} ModulePickerOption */
/** @typedef {{ options: PickerOption[], initialValues: string[] }} Picker */
/** @typedef {{ options: ModulePickerOption[], initialValues: string[] }} ModulePicker */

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
 * 24-bit TrueColor styling that honours Node's own colour-enable rules (`NO_COLOR`, `FORCE_COLOR`, TTY).
 * @param {string} str
 * @param {{ fg?: Rgb, bg?: Rgb, bold?: boolean }} codes
 */
function paint(str, { fg, bg, bold = false }) {
  if (styleText('bold', 'x') === 'x') return str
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
 * @param {Record<string, any>} messages
 * @param {PromptOutput} [output]
 */
export function showIntro(messages, output = process.stdout) {
  const columns = output.columns || 80
  if (columns >= NARROW_LOGO_COLUMNS) showLogo(messages, columns, output)
  intro(paint(` ${message(messages, 'title')} `, { fg: LOGO_WHITE, bg: TILE_COBALT, bold: true }), { output })
  if (columns < NARROW_LOGO_COLUMNS) {
    log.message(
      [
        paint(message(messages, 'eyebrow'), { fg: ACCENT_PERIWINKLE }),
        message(messages, 'intro'),
        styleText('dim', message(messages, 'credit')),
      ].join('\n'),
      { output },
    )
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
    { plain: blankTile, styled: paint(blankTile, { bg: TILE_COBALT }) },
    ...markLines.map((line) => {
      const padded = [...`${line}${' '.repeat(markWidth - [...line].length)}`]
      const leftBa = ` ${padded.slice(0, BA_SPLIT_COLUMN).join('')}`
      const rightMd = `${padded.slice(BA_SPLIT_COLUMN).join('')} `
      return {
        plain: `${leftBa}${rightMd}`,
        styled: `${paint(leftBa, { fg: LOGO_WHITE, bg: TILE_COBALT })}${paint(rightMd, { fg: ACCENT_PERIWINKLE, bg: TILE_COBALT })}`,
      }
    }),
    { plain: blankTile, styled: paint(blankTile, { bg: TILE_COBALT }) },
  ]

  const eyebrow = message(messages, 'eyebrow')
  const introLines = message(messages, 'intro').split('\n')
  const credit = message(messages, 'credit')
  const copyRows = [
    { plain: eyebrow, styled: paint(eyebrow, { fg: ACCENT_PERIWINKLE }) },
    ...introLines.map((line) => ({ plain: line, styled: line })),
    { plain: '', styled: '' },
    { plain: credit, styled: styleText('dim', credit) },
  ]

  const wide = columns >= WIDE_LOGO_COLUMNS
  /** @type {{ plain: string, styled: string }[]} */
  let rows
  if (wide) {
    const wordmark = message(messages, 'logoWide').split('\n')
    const rightRows = [
      ...wordmark.map((line) => ({ plain: line, styled: paint(line, { fg: LOGO_WHITE, bold: true }) })),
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
        ? { plain: `${left.plain}  ${word}`, styled: `${left.styled}  ${paint(word, { fg: LOGO_WHITE, bold: true })}` }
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
    formatBorder: (border) => paint(border, { fg: BOX_SLATE }),
    output,
  })
}

/**
 * @param {string} text
 * @param {string} [title]
 */
export function showNote(text, title) {
  note(text, title, {
    format: (line) => line.startsWith('Next ')
      ? paint(line, { fg: ACCENT_PERIWINKLE, bold: true })
      : styleText('dim', line),
  })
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
    if (!next || seen.has(next)) continue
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

  /** @type {string[]} */
  const pulled = []
  /** @type {Set<string>} */
  const triggers = new Set()
  for (const opt of shown) {
    if (!nextSet.has(opt.value)) continue
    for (const dep of dependenciesOf(opt.value, byCode)) {
      if (!nextSet.has(dep)) {
        nextSet.add(dep)
        pulled.push(byCode.get(dep)?.label ?? dep)
        triggers.add(opt.label)
      }
    }
  }
  if (pulled.length > 0) {
    notice = message(messages, 'moduleAutoSelected', {
      modules: pulled.join(', '),
      by: [...triggers].join(', '),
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
  return {
    options: pickerOptions,
    initialValues: reconcileModuleSelection([], rawInitial, pickerOptions, messages).values,
  }
}

/**
 * @param {Record<string, any>} messages
 * @param {ModuleDefinition[]} modules
 * @param {{ installedCodes: string[], installedVersions: Record<string, string> }} options
 * @returns {Promise<string[]>}
 */
export async function chooseModules(messages, modules, options) {
  const picker = modulePicker(messages, modules, options)
  const nameWidth = Math.max(...picker.options.map((opt) => opt.label.length)) + 2
  const maxTag = Math.max(0, ...picker.options.map((opt) => opt.tag.length))
  const tagWidth = maxTag > 0 ? maxTag + 2 : 0
  const title = message(messages, 'modulesPrompt')

  let previous = [...picker.initialValues]
  let notice = ''

  const prompt = new MultiSelectPrompt({
    options: picker.options,
    initialValues: picker.initialValues,
    required: false,
    render() {
      const selected = this.value ?? []
      const header = `${styleText('gray', S_BAR)}\n${symbol(this.state)}  ${title}\n`
      if (this.state === 'submit') {
        const picked = this.options
          .filter((opt) => selected.includes(opt.value))
          .map((opt) => styleText('dim', opt.label))
          .join(styleText('dim', ', ')) || styleText('dim', 'none')
        return `${header}${styleText('gray', S_BAR)}  ${picked}`
      }
      if (this.state === 'cancel') {
        const cancelled = this.options
          .filter((opt) => selected.includes(opt.value))
          .map((opt) => styleText(['strikethrough', 'dim'], opt.label))
          .join(styleText('dim', ', '))
        return cancelled
          ? `${header}${styleText('gray', S_BAR)}  ${cancelled}\n${styleText('gray', S_BAR)}`
          : `${header}${styleText('gray', S_BAR)}`
      }

      const reqMap = requiredByNames(selected, this.options)
      const bar = `${symbolBar(this.state) ?? styleText('cyan', S_BAR)}  `
      const footerLines = formatInstructionFooter(undefined, MULTISELECT_INSTRUCTIONS, true)
      const rows = limitOptions({
        options: this.options,
        cursor: this.cursor,
        columnPadding: bar.length,
        rowPadding: header.split('\n').length + footerLines.length + (notice ? 2 : 1),
        style: (opt, active) => {
          const ticked = selected.includes(opt.value)
          const check = ticked
            ? styleText('green', S_CHECKBOX_SELECTED)
            : active
              ? styleText('cyan', S_CHECKBOX_ACTIVE)
              : styleText('dim', S_CHECKBOX_INACTIVE)
          const paddedName = opt.label.padEnd(nameWidth)
          const name = active ? paddedName : ticked ? styleText('white', paddedName) : styleText('dim', paddedName)
          const tag = tagWidth > 0 ? paint(opt.tag.padEnd(tagWidth), { fg: ACCENT_PERIWINKLE }) : ''
          const desc = styleText('dim', opt.hint)
          const owners = reqMap.get(opt.value) ?? []
          const reqBadge = owners.length > 0
            ? `  ${styleText('yellow', message(messages, 'moduleRequiredTag', { by: owners.map((n) => n.replace(/^BMad\s+/, '')).join(', ') }))}`
            : ''
          return `${check} ${name}${tag}${desc}${reqBadge}`
        },
      })
      const noticeLine = notice ? `\n${bar}${styleText('yellow', `↳ ${notice}`)}` : ''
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
