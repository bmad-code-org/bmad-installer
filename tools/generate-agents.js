// Writes agents.json from the agent table in the installed skills CLI bundle. Run it after every
// `skills` version bump: `node tools/generate-agents.js`. test/agents.test.js fails until you do.
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join, posix } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import ts from 'typescript'

/** @typedef {import('../src/agents.js').Agent} AgentEntry */
/** @typedef {import('../src/agents.js').AgentsFile} AgentsFile */

const HOME = '/__home__'
const CWD = '/__project__'
// Eve is the CLI's own subagent host; its pickers leave it out and so does this list.
const SKIPPED = new Set(['eve'])

export const AGENTS_FILE = fileURLToPath(new URL('../agents.json', import.meta.url))

function skillsPackageDir() {
  return dirname(createRequire(import.meta.url).resolve('skills/package.json'))
}

/** @param {string} path */
function portable(path) {
  if (path === HOME || path.startsWith(`${HOME}/`)) return `~${path.slice(HOME.length)}`
  if (path.startsWith(`${CWD}/`)) return `./${path.slice(CWD.length + 1)}`
  return path
}

/**
 * Extracts the top-level `const home = homedir(); ... const agents = { ... };` statements from a
 * bundled file via TypeScript AST traversal, or returns null when the file does not hold the table.
 * @param {string} bundle
 * @returns {string | null}
 */
function findAgentSlice(bundle) {
  const sourceFile = ts.createSourceFile('bundle.mjs', bundle, ts.ScriptTarget.Latest, false, ts.ScriptKind.JS)
  /** @type {ts.VariableStatement | null} */
  let homeStmt = null
  /** @type {ts.VariableStatement | null} */
  let agentsStmt = null

  for (const stmt of sourceFile.statements) {
    if (!ts.isVariableStatement(stmt)) continue
    for (const decl of stmt.declarationList.declarations) {
      if (!ts.isIdentifier(decl.name) || !decl.initializer) continue
      if (
        decl.name.text === 'home' &&
        ts.isCallExpression(decl.initializer) &&
        ts.isIdentifier(decl.initializer.expression) &&
        decl.initializer.expression.text === 'homedir'
      ) {
        homeStmt = stmt
      }
      if (decl.name.text === 'agents' && ts.isObjectLiteralExpression(decl.initializer) && homeStmt) {
        agentsStmt = stmt
        break
      }
    }
    if (agentsStmt) break
  }

  if (!homeStmt || !agentsStmt) return null
  return bundle.slice(homeStmt.getStart(sourceFile), agentsStmt.getEnd())
}

/**
 * Locates the bundled module holding the agent table (`dist/cli.mjs` in older skills builds, or a
 * shared chunk under `dist/_chunks/` in newer split builds).
 * @param {string} dir
 * @returns {Promise<string>}
 */
export async function readAgentsBundle(dir) {
  const candidates = [join(dir, 'dist', 'cli.mjs')]
  const chunksDir = join(dir, 'dist', '_chunks')
  try {
    const entries = await readdir(chunksDir, { withFileTypes: true })
    const chunks = entries
      .filter((entry) => entry.isFile() && entry.name.endsWith('.mjs'))
      .map((entry) => entry.name)
      .sort()
    for (const name of chunks) candidates.push(join(chunksDir, name))
  } catch (err) {
    if (/** @type {NodeJS.ErrnoException} */ (err)?.code !== 'ENOENT') throw err
  }
  for (const file of candidates) {
    try {
      const text = await readFile(file, 'utf8')
      if (findAgentSlice(text) !== null) return text
    } catch (err) {
      if (/** @type {NodeJS.ErrnoException} */ (err)?.code !== 'ENOENT') throw err
    }
  }
  throw new Error('agent table not found in the skills CLI bundle')
}

/**
 * Runs the bundle's agent table with a fake file system that answers "no" to every path, so each
 * detection checks every path it knows and the list of asked paths is its detection rule. Environment
 * overrides such as CODEX_HOME are left unset, so the defaults are what gets recorded.
 * @param {string} bundle
 * @returns {Promise<AgentEntry[]>}
 */
export async function agentsFromBundle(bundle) {
  const slice = findAgentSlice(bundle)
  if (slice === null) throw new Error('agent table not found in the skills CLI bundle')

  /** @type {string[]} */
  let asked = []
  const context = vm.createContext({
    homedir: () => HOME,
    platform: () => 'linux',
    join: posix.join,
    existsSync: (/** @type {string} */ path) => (asked.push(path), false),
    readFileSync: () => {
      throw new Error('not readable')
    },
    xdgConfig: undefined,
    process: { env: {}, cwd: () => CWD, platform: 'linux' },
  })
  const table = vm.runInContext(`${slice}\nagents`, context)

  /** @type {AgentEntry[]} */
  const entries = []
  for (const [id, config] of Object.entries(table)) {
    if (SKIPPED.has(id)) continue
    asked = []
    await config.detectInstalled()
    entries.push({ id, name: config.displayName, skillsDir: config.skillsDir, detect: [...new Set(asked.map(portable))] })
  }
  return entries
}

/** @returns {Promise<AgentsFile>} */
export async function generateAgents() {
  const dir = skillsPackageDir()
  const pkg = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8'))
  const bundle = await readAgentsBundle(dir)
  return { skillsVersion: pkg.version, agents: await agentsFromBundle(bundle) }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const file = await generateAgents()
  await writeFile(AGENTS_FILE, `${JSON.stringify(file, null, 2)}\n`)
  console.log(`Wrote ${file.agents.length} agents from skills ${file.skillsVersion} to agents.json`)
}
