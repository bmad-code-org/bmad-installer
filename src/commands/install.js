import { detectContext, everyAgentHolds } from '../agents.js'
import { SETUP_NEXT } from '../bmad-scripts.js'
import { installedModuleCodes } from '../installed.js'
import { message } from '../messages.js'
import { nodeFailureHint, runPreflight, uvInstallCommand } from '../preflight.js'
import { Cancelled } from '../prompts.js'
import { renderFailures } from '../report.js'
import { agentsToInstall } from './agent-choice.js'
import { applyCalls } from './apply.js'
import { endRun } from './ending.js'
import { readExisting } from './existing-install.js'
import { chosenModules, moduleCalls, repeatCommand, requiredCodes } from './install-plan.js'
import { announceUpdate, pickModuleCodes, resolveDirectory } from './install-steps.js'
import { update } from './update.js'

/** @typedef {import('../cli.js').CliOptions} CliOptions */
/** @typedef {import('./deps.js').CommandDeps} CommandDeps */

/**
 * @param {CliOptions} options
 * @param {CommandDeps} deps
 * @returns {Promise<number>}
 */
export async function install(options, deps) {
  const { messages, modules, prompts, runner } = deps
  const interactive = !options.yes

  prompts.showIntro(messages)
  await announceUpdate(deps)
  const { uv } = await runPreflight({ interactive, runner, messages, terminal: deps.terminal, agent: deps.agent })
  const hasUv = uv !== null
  if (!hasUv) prompts.warn(message(messages, 'uvMissing', { installCommand: uvInstallCommand(messages) }))

  const directory = await resolveDirectory(options, deps, interactive)
  const existing = await readExisting(directory, deps, { hasUv })
  if (existing.state.legacyManifest && existing.codes.length === 0 && interactive) {
    if (!(await prompts.confirm(message(messages, 'legacyUpgradeConfirm'), false))) throw new Cancelled()
  }
  if (existing.codes.length > 0 && interactive && (await prompts.chooseExistingAction(messages)) === 'update') {
    return update({ ...options, directory }, deps, { checked: true, hasUv })
  }

  const picked = await pickModuleCodes(options, deps, existing)
  const chosen = chosenModules(picked, modules)
  const pulledIn = requiredCodes(picked, modules).filter((code) => !existing.codes.includes(code))
  if (pulledIn.length > 0) {
    const names = pulledIn.map((code) => modules.find((module) => module.code === code)?.name ?? code)
    prompts.say(message(messages, 'modulesRequired', { modules: names.join(', ') }))
  }
  for (const module of chosen) {
    if (module.deprecated) {
      prompts.warn(message(messages, 'deprecatedModule', { module: module.name, reason: module.deprecated }))
    }
  }
  const kept = modules.filter((module) => !module.always && existing.codes.includes(module.code) && !chosen.some((picked) => picked.code === module.code))
  if (kept.length > 0) {
    prompts.warn(message(messages, 'modulesKept', { modules: kept.map((module) => module.name).join(', ') }))
  }

  const agents = await agentsToInstall(options, deps, directory, interactive)
  const { failures, bmadSkillDir, report, skills } = await applyCalls(deps, {
    directory,
    agents,
    spinner: 'installingSpinner',
    hasUv,
    plan: () => {
      const context = (deps.detect ?? detectContext)(directory)
      return moduleCalls(chosen, existing.report, (record) => everyAgentHolds(deps.agents, agents, record, context))
    },
  })
  if (!bmadSkillDir || (hasUv && !report)) {
    prompts.fail(failures.length > 0
      ? [renderFailures(failures, messages), nodeFailureHint(messages, deps.node)].filter(Boolean).join('\n')
      : message(messages, 'firstInstallNotInProject', { directory }))
    return 1
  }

  const fallbackModules = report
    ? undefined
    : [...new Set([
        ...installedModuleCodes({ skills, bmadSkillDir, legacyManifest: false }, modules),
        ...chosen.filter((module) => module.custom).map((module) => module.code),
      ])]
  await endRun(deps, { report, bmadSkillDir, before: existing.versions, failures, directory, agents, repeat: repeatCommand(chosen, agents), fallbackModules, interactive })
  return failures.length === 0 && (!report || report.current || report.next === SETUP_NEXT) ? 0 : 1
}
