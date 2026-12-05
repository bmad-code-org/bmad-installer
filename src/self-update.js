import semver from 'semver'
import { packageName } from './version.js'

/** @typedef {import('./run.js').Runner} Runner */

const NPM_VIEW_TIMEOUT_MS = 5000

/**
 * @param {string} version
 * @returns {'next' | 'latest'}
 */
export function distTag(version) {
  return semver.prerelease(version) ? 'next' : 'latest'
}

/**
 * @param {{ runner: Runner, version: string, timeoutMs?: number }} deps
 * @returns {Promise<string | null>}
 */
export async function newerVersion(deps) {
  const { runner, version, timeoutMs = NPM_VIEW_TIMEOUT_MS } = deps
  const ours = semver.parse(version)
  if (!ours) return null
  try {
    const result = await runner({
      argv: ['npm', 'view', `${packageName}@${distTag(version)}`, 'version'],
      timeoutMs,
    })
    if (result.timedOut || result.code !== 0) return null
    const latest = result.stdout.trim()
    const parsed = semver.parse(latest)
    if (!parsed) return null
    return semver.gt(parsed, ours) ? latest : null
  } catch {
    return null
  }
}
