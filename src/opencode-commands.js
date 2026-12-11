import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parse } from 'yaml'
import { BMAD_SKILL } from './installed.js'

const COMMANDS_DIR = '.opencode/commands'
const COMMAND_ID = /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/
const RESERVED_COMMANDS = new Set([
  'review', 'commit', 'init', 'help', 'skills', 'fast', 'compact', 'clear', 'undo', 'redo',
  'edit', 'editor', 'exit', 'quit', 'theme', 'config', 'model', 'session',
])

/**
 * Create OpenCode slash commands for installed BMad skills. Existing files are refreshed only
 * when their body still matches the generated skill pointer; user-edited commands are preserved.
 * @param {string} projectDir
 * @param {import('./skills-cli.js').ListedSkill[]} skills
 * @returns {Promise<number>} Number of commands created or refreshed
 */
export async function installOpenCodeCommands(projectDir, skills) {
  const commandsDir = join(projectDir, COMMANDS_DIR)
  let changed = 0

  for (const skill of skills) {
    if (!isBmadSkill(skill.name) || !COMMAND_ID.test(skill.name) || RESERVED_COMMANDS.has(skill.name) || skill.scope !== 'project') continue

    let description
    try {
      const contents = await readFile(join(skill.path, 'SKILL.md'), 'utf8')
      description = skillDescription(contents)
    } catch {
      continue
    }
    if (!description) description = `Run the ${skill.name} skill`

    const body = commandBody(description, skill.name)
    const commandPath = join(commandsDir, `${skill.name}.md`)
    let existing
    try {
      existing = await readFile(commandPath, 'utf8')
    } catch (error) {
      if (!(error instanceof Error) || !('code' in error) || error.code !== 'ENOENT') continue
    }

    if (existing === body) continue
    if (existing !== undefined && !isGeneratedCommand(existing, skill.name)) continue

    try {
      await mkdir(commandsDir, { recursive: true })
      await writeFile(commandPath, body, 'utf8')
      changed++
    } catch {
      // Command files are an optional convenience; do not fail the skill install.
    }
  }

  return changed
}

/** @param {string} name */
function isBmadSkill(name) {
  return name === BMAD_SKILL || name.startsWith('bmad-') || name.startsWith('bmod-')
}

/** @param {string} contents */
function skillDescription(contents) {
  const frontmatter = /^---\s*\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(contents)?.[1]
  if (!frontmatter) return ''
  try {
    const description = parse(frontmatter)?.description
    return typeof description === 'string' ? description.replaceAll(/[\r\n]+/g, ' ').trim() : ''
  } catch {
    return ''
  }
}

/** @param {string} description @param {string} name */
function commandBody(description, name) {
  return `---\ndescription: ${JSON.stringify(description)}\n---\n\n@skills/${name}\n`
}

/** @param {string} contents @param {string} name */
function isGeneratedCommand(contents, name) {
  const trimmed = contents.trim()
  if (!trimmed.endsWith(`@skills/${name}`)) return false
  const frontmatter = /^---\n([\s\S]*?)\n---\n/.exec(trimmed)?.[1]
  return Boolean(frontmatter && frontmatter.split('\n').length === 1 && frontmatter.startsWith('description:'))
}
