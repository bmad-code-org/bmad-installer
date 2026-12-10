import { test } from 'node:test'
import assert from 'node:assert/strict'
import { access, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { installOpenCodeCommands } from '../src/opencode-commands.js'
import { tempDir } from './helpers/command-fakes.js'

test('creates OpenCode commands for project BMad skills and preserves user commands', async (t) => {
  const dir = await tempDir(t)
  const skillDir = join(dir, '.agents', 'skills', 'bmad-agent-pm')
  await mkdir(skillDir, { recursive: true })
  await writeFile(join(skillDir, 'SKILL.md'), '---\nname: bmad-agent-pm\ndescription: "Manage product plans: from discovery"\n---\n')
  const commandsDir = join(dir, '.opencode', 'commands')
  await mkdir(commandsDir, { recursive: true })
  await writeFile(join(commandsDir, 'bmad-custom.md'), 'My custom command\n')

  const created = await installOpenCodeCommands(dir, [
    { name: 'bmad-agent-pm', path: skillDir, scope: 'project', agents: ['opencode'], source: 'a/b' },
    { name: 'third-party-skill', path: skillDir, scope: 'project', agents: ['opencode'], source: 'a/b' },
    { name: 'bmad-global', path: skillDir, scope: 'global', agents: ['opencode'], source: 'a/b' },
  ])

  assert.equal(created, 1)
  assert.equal(
    await readFile(join(commandsDir, 'bmad-agent-pm.md'), 'utf8'),
    '---\ndescription: "Manage product plans: from discovery"\n---\n\n@skills/bmad-agent-pm\n',
  )
  assert.equal(await readFile(join(commandsDir, 'bmad-custom.md'), 'utf8'), 'My custom command\n')
  assert.equal(await installOpenCodeCommands(dir, [{ name: 'bmad-agent-pm', path: skillDir, scope: 'project', agents: [], source: 'a/b' }]), 0)

  await writeFile(join(skillDir, 'SKILL.md'), '---\nname: bmad-agent-pm\ndescription: Updated description\n---\n')
  assert.equal(await installOpenCodeCommands(dir, [{ name: 'bmad-agent-pm', path: skillDir, scope: 'project', agents: [], source: 'a/b' }]), 1)
  assert.match(await readFile(join(commandsDir, 'bmad-agent-pm.md'), 'utf8'), /description: "Updated description"/)
})

test('does not create the commands directory when there are no installed BMad skills', async (t) => {
  const dir = await tempDir(t)
  assert.equal(await installOpenCodeCommands(dir, []), 0)
  await assert.rejects(() => access(join(dir, '.opencode', 'commands')))
})
