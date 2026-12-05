import { WriteStream } from 'node:tty'
import { Chalk } from 'chalk'
import stringWidth from 'string-width'
import wrapAnsi from 'wrap-ansi'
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

/** @typedef {import('chalk').ColorSupportLevel} ColorLevel */
/** @typedef {import('node:stream').Writable & { columns?: number, getColorDepth?: (env?: NodeJS.ProcessEnv) => number, hasColors?: (count?: number) => boolean }} PromptOutput */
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
 * @param {number} depth
 * @returns {ColorLevel}
 */
function depthToLevel(depth) {
  if (depth >= 24) return 3
  if (depth >= 8) return 2
  if (depth >= 4) return 1
  return 0
}

/**
 * Resolves chalk colour capability (0 = none, 1 = 16-colour, 2 = 256-colour, 3 = truecolor)
 * from env overrides first, then the target output stream.
 * @param {PromptOutput} [output]
 * @returns {ColorLevel}
 */
export function colorLevel(output = process.stdout) {
  const { FORCE_COLOR, NO_COLOR, NODE_DISABLE_COLORS } = process.env
  if (FORCE_COLOR !== undefined) return depthToLevel(WriteStream.prototype.getColorDepth({ FORCE_COLOR }))
  if (NO_COLOR || NODE_DISABLE_COLORS) return 0
  if (typeof output.getColorDepth === 'function') return depthToLevel(output.getColorDepth())
  if (typeof output.hasColors === 'function') {
    if (output.hasColors(2 ** 24)) return 3
    if (output.hasColors(256)) return 2
    if (output.hasColors()) return 1
  }
  return 0
}

/**
 * @param {PromptOutput} [output]
 */
export function createStyler(output = process.stdout) {
  return new Chalk({ level: colorLevel(output) })
}

/**
 * Wraps text (including ANSI-styled strings and long URLs) to `maxWidth` terminal columns.
 * @param {string} str
 * @param {number} maxWidth
 * @returns {string}
 */
export function wrapText(str, maxWidth) {
  return wrapAnsi(str, maxWidth, { hard: true })
}

/**
 * Pads `str` on the right with spaces to at least `width` visible terminal columns.
 * @param {string} str
 * @param {number} width
 * @returns {string}
 */
export function padEndWidth(str, width) {
  const missing = width - stringWidth(str)
  return missing > 0 ? `${str}${' '.repeat(missing)}` : str
}

/**
 * @param {Record<string, any>} messages
 * @param {PromptOutput} [output]
 */
export function showIntro(messages, output = process.stdout) {
  const c = createStyler(output)
  const columns = output.columns || 80
  if (columns >= NARROW_LOGO_COLUMNS) showLogo(messages, columns, output, c)
  intro(
    c.bgRgb(...TILE_COBALT).bold.rgb(...LOGO_WHITE)(` ${message(messages, 'title')} `),
    { output },
  )
  if (columns < NARROW_LOGO_COLUMNS) {
    const maxWidth = Math.max(20, columns - 3)
    const eyebrow = wrapText(c.rgb(...ACCENT_PERIWINKLE)(message(messages, 'eyebrow')), maxWidth)
    const introBody = wrapText(message(messages, 'intro'), maxWidth)
    const credit = wrapText(c.dim(message(messages, 'credit')), maxWidth)
    log.message([eyebrow, introBody, credit].join('\n'), { output })
  }
}

/**
 * @param {Record<string, any>} messages
 * @param {number} columns
 * @param {PromptOutput} output
 * @param {import('chalk').ChalkInstance} c
 */
function showLogo(messages, columns, output, c) {
  const markLines = message(messages, 'logoMark').split('\n')
  const markWidth = Math.max(...markLines.map((line) => stringWidth(line)))
  const tileWidth = markWidth + 2
  const blankTile = ' '.repeat(tileWidth)
  const tile = [
    c.bgRgb(...TILE_COBALT)(blankTile),
    ...markLines.map((line) => {
      const padded = [...padEndWidth(line, markWidth)]
      const leftBa = ` ${padded.slice(0, BA_SPLIT_COLUMN).join('')}`
      const rightMd = `${padded.slice(BA_SPLIT_COLUMN).join('')} `
      return (
        c.bgRgb(...TILE_COBALT).rgb(...LOGO_WHITE)(leftBa) +
        c.bgRgb(...TILE_COBALT).rgb(...ACCENT_PERIWINKLE)(rightMd)
      )
    }),
    c.bgRgb(...TILE_COBALT)(blankTile),
  ]

  const eyebrow = message(messages, 'eyebrow')
  const introLines = message(messages, 'intro').split('\n')
  const credit = message(messages, 'credit')
  const copyRows = [
    c.rgb(...ACCENT_PERIWINKLE)(eyebrow),
    ...introLines,
    '',
    c.dim(credit),
  ]

  const wide = columns >= WIDE_LOGO_COLUMNS
  /** @type {string[]} */
  let rows
  if (wide) {
    const wordmark = message(messages, 'logoWide').split('\n')
    const rightRows = [
      ...wordmark.map((line) => c.bold.rgb(...LOGO_WHITE)(line)),
      '',
      ...copyRows,
    ]
    const count = Math.max(tile.length, rightRows.length)
    rows = Array.from({ length: count }, (_, i) => {
      const left = tile[i] ?? blankTile
      const right = rightRows[i] ?? ''
      return right ? `${left}    ${right}` : left
    })
  } else {
    const narrowWordmark = message(messages, 'logoNarrow').split('\n')
    const count = Math.max(tile.length, narrowWordmark.length)
    const topRows = Array.from({ length: count }, (_, i) => {
      const left = tile[i] ?? blankTile
      const word = narrowWordmark[i] ?? ''
      return word ? `${left}  ${c.bold.rgb(...LOGO_WHITE)(word)}` : left
    })
    rows = [...topRows, '', ...copyRows]
  }

  let width = Math.max(...rows.map((row) => stringWidth(row)))
  if (width % 2 !== 0) width += 1
  const body = ['', ...rows.map((row) => padEndWidth(row, width)), ''].join('\n')
  box(body, '', {
    contentAlign: 'center',
    contentPadding: wide ? 3 : 2,
    width: 'auto',
    rounded: true,
    withGuide: false,
    formatBorder: (border) => c.rgb(...BOX_SLATE)(border),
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
  const c = createStyler(output)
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
        return afterBlank && line ? c.bold.rgb(...ACCENT_PERIWINKLE)(line) : line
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
  const c = createStyler(output)
  const picker = modulePicker(messages, modules, options)
  const nameWidth = Math.max(...picker.options.map((opt) => stringWidth(opt.label))) + 2
  const maxTag = Math.max(0, ...picker.options.map((opt) => stringWidth(opt.tag)))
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
      const header = `${c.gray(S_BAR)}\n${symbol(this.state)}  ${title}\n`
      if (this.state === 'submit') {
        const picked = this.options
          .filter((opt) => selected.includes(opt.value))
          .map((opt) => c.dim(opt.label))
          .join(c.dim(', ')) || c.dim(message(messages, 'modulesNone'))
        return `${header}${c.gray(S_BAR)}  ${picked}`
      }
      if (this.state === 'cancel') {
        const cancelled = this.options
          .filter((opt) => selected.includes(opt.value))
          .map((opt) => c.strikethrough.dim(opt.label))
          .join(c.dim(', '))
        return cancelled
          ? `${header}${c.gray(S_BAR)}  ${cancelled}\n${c.gray(S_BAR)}`
          : `${header}${c.gray(S_BAR)}`
      }

      const reqMap = requiredByNames(selected, this.options)
      const bar = `${symbolBar(this.state) ?? c.cyan(S_BAR)}  `
      const footerLines = formatInstructionFooter(output, MULTISELECT_INSTRUCTIONS, true)
      const rows = limitOptions({
        output,
        options: this.options,
        cursor: this.cursor,
        columnPadding: stringWidth(bar),
        rowPadding: header.split('\n').length + footerLines.length + (notice ? 2 : 1),
        style: (opt, active) => {
          const pointer = active ? c.rgb(...ACCENT_PERIWINKLE)(POINTER_ACTIVE) : ' '
          const ticked = selected.includes(opt.value)
          const check = ticked
            ? c.green(S_CHECKBOX_SELECTED)
            : active
              ? c.cyan(S_CHECKBOX_ACTIVE)
              : c.dim(S_CHECKBOX_INACTIVE)
          const paddedName = padEndWidth(opt.label, nameWidth)
          const name = active ? paddedName : ticked ? c.white(paddedName) : c.dim(paddedName)
          const tag = tagWidth > 0 ? c.rgb(...ACCENT_PERIWINKLE)(padEndWidth(opt.tag, tagWidth)) : ''
          const desc = c.dim(opt.hint)
          const owners = reqMap.get(opt.value) ?? []
          const reqBadge = owners.length > 0
            ? `  ${c.yellow(message(messages, 'moduleRequiredTag', { by: owners.map(stripBrandPrefix).join(', ') }))}`
            : ''
          return `${pointer} ${check} ${name}${tag}${desc}${reqBadge}`
        },
      })
      const noticeLine = notice ? `\n${bar}${c.yellow(message(messages, 'moduleNotice', { notice }))}` : ''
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
