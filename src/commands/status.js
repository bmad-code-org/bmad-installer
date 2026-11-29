import { resolve } from 'node:path'
import { inspectInstall, installedModuleCodes } from '../installed.js'
import { message } from '../messages.js'
import { findModule } from '../modules.js'
import { uvInstallCommand, uvVersion } from '../preflight.js'
import { renderStatus } from '../report.js'
import { statusWithSpinner } from './existing-install.js'

/** @typedef {import('../cli.js').CliOptions} CliOptions */
/** @typedef {import('./deps.js').CommandDeps} CommandDeps */

/**
 * @param {CliOptions} options
 * @param {CommandDeps} deps
 * @returns {Promise<number>}
 */
export async function status(options, deps) {
  const { messages, modules, prompts, skillsCli, cwd } = deps
  const directory = resolve(cwd, options.directory ?? cwd)
  const state = await inspectInstall(directory, skillsCli)
  if (!state.bmadSkillDir) {
    prompts.fail(message(messages, state.legacyManifest ? 'legacyNoV7' : 'nothingInstalled'))
    return 1
  }

  if (await uvVersion(deps.runner) === null) {
    prompts.warn(message(messages, 'uvMissing', { installCommand: uvInstallCommand(messages) }))
    const names = installedModuleCodes(state, modules).map((code) => findModule(modules, code)?.name ?? code)
    prompts.showNote(message(messages, 'statusNoUv', {
      modules: names.length > 0 ? names.join(', ') : 'BMad',
      count: state.skills.length,
    }))
    return 1
  }

  const report = await statusWithSpinner(deps, state.bmadSkillDir, directory)
  prompts.showNote(renderStatus(report, { failures: [], messages, modules }))
  return report.current ? 0 : 1
}
