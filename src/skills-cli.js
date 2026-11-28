import { createRequire } from 'node:module'

/** @typedef {import('./run.js').RunResult} RunResult */
/** @typedef {import('./run.js').Runner} Runner */
/** @typedef {{ name?: string, status: 'installed' | 'failed' | 'skipped', error?: string, reason?: string, path?: string, agents?: string[], mode?: string }} AddResult */
/** @typedef {{ name: string, path: string, scope: 'project' | 'global', agents: string[], source: string | null, status?: 'tracked' | 'modified' | 'untracked' | 'missing' }} ListedSkill */
/** @typedef {{ source: string, skills: string[], agents: string[] }} AddRequest */

export class SkillsCliError extends Error {
  name = 'SkillsCliError'
}

/** @returns {string} */
export function skillsCliBin() {
  return createRequire(import.meta.url).resolve('skills/bin/cli.mjs')
}

/**
 * @param {NodeJS.ProcessEnv} base
 * @param {{ telemetry: boolean }} options
 * @returns {NodeJS.ProcessEnv}
 */
export function childEnv(base, options) {
  const env = { ...base }
  if (!options.telemetry) env.DO_NOT_TRACK = '1'
  return env
}

/**
 * `-s` and `-a` swallow every following non-dash token, so `--metadata` comes after them.
 * @param {AddRequest} request
 * @param {{ copy: boolean, metadata: object }} options
 * @returns {string[]}
 */
export function addArgv(request, options) {
  const argv = [process.execPath, skillsCliBin(), 'add', request.source, '-s', ...request.skills, '-a', ...request.agents]
  argv.push('--metadata', JSON.stringify(options.metadata))
  if (options.copy) argv.push('--copy')
  argv.push('-y', '--json')
  return argv
}

/** @returns {string[]} */
export function listArgv() {
  return [process.execPath, skillsCliBin(), 'list', '--json']
}

/**
 * @param {string} stdout
 * @returns {AddResult[]}
 */
export function parseAddResults(stdout) {
  return parseJsonArray(stdout)
}

/**
 * Drops entries from `skills-lock.json` that are not installed on disk (`path: null`, `status: 'missing'`).
 * @param {unknown} entry
 * @returns {entry is ListedSkill}
 */
export function isInstalledListedSkill(entry) {
  if (!entry || typeof entry !== 'object') return false
  const skill = /** @type {Record<string, unknown>} */ (entry)
  return typeof skill.path === 'string' && skill.path !== '' && skill.status !== 'missing'
}

/**
 * @param {string} stdout
 * @returns {ListedSkill[]}
 */
export function parseListResults(stdout) {
  return parseJsonArray(stdout).filter(isInstalledListedSkill)
}

/**
 * @param {string} stdout
 * @returns {any[]}
 */
function parseJsonArray(stdout) {
  let parsed
  try {
    parsed = JSON.parse(stdout)
  } catch {
    throw new SkillsCliError('skills CLI stdout is not JSON')
  }
  if (!Array.isArray(parsed)) throw new SkillsCliError('skills CLI stdout is not a JSON array')
  return parsed
}

/**
 * @param {RunResult} result
 * @returns {string}
 */
function failureReason(result) {
  const lines = result.stderr.split('\n').map((line) => line.trim()).filter(Boolean)
  return lines.at(-1) ?? `skills CLI exited with code ${result.code}`
}

/**
 * @param {{ runner: Runner, env: NodeJS.ProcessEnv, telemetry: boolean, copy: boolean, metadata: object }} deps
 */
export function createSkillsCli(deps) {
  const env = childEnv(deps.env, { telemetry: deps.telemetry })
  const { copy, metadata } = deps

  return {
    /**
     * @param {AddRequest & { cwd: string }} request
     * @returns {Promise<AddResult[]>}
     */
    async add(request) {
      const result = await deps.runner({
        argv: addArgv(request, { copy, metadata }),
        cwd: request.cwd,
        env,
      })
      try {
        return parseAddResults(result.stdout)
      } catch {
        return [{ status: 'failed', error: failureReason(result) }]
      }
    },
    /**
     * @param {{ cwd: string }} options
     * @returns {Promise<ListedSkill[]>}
     */
    async list(options) {
      const result = await deps.runner({ argv: listArgv(), cwd: options.cwd, env })
      if (result.code !== 0 && result.stdout.trim() === '') return []
      return parseListResults(result.stdout)
    },
  }
}
