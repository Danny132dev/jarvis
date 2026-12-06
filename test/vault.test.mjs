import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createVault, notePath, vaultConfig } from '../bridge/vault.mjs'

const fresh = () => {
  const dir = mkdtempSync(join(tmpdir(), 'jarvis-vault-'))
  mkdirSync(join(dir, 'Projects'))
  writeFileSync(join(dir, 'Projects', 'Website.md'), '# Website\nRebuild it in Astro.\n')
  return dir
}

test('note paths stay inside the vault and out of hidden folders', () => {
  const root = '/v'
  assert.equal(notePath(root, 'a/b'), '/v/a/b.md')
  assert.throws(() => notePath(root, '../etc/passwd'), /outside/)
  assert.throws(() => notePath(root, '/../../x'), /outside/)
  assert.throws(() => notePath(root, '.obsidian/workspace'), /off limits/)
  assert.throws(() => notePath(root, 'x/.git/config'), /off limits/)
})

test('search, read, write, remember and log', async () => {
  const dir = fresh()
  const vault = createVault(vaultConfig({ JARVIS_VAULT: dir }))
  await vault.init()
  const hits = await vault.search('astro')
  assert.equal(hits[0].path, 'Projects/Website.md')
  assert.equal((await vault.search('nothing-matches-this')).length, 0)

  await vault.writeNote('Ideas', '# Ideas\n- one', 'create')
  await assert.rejects(vault.writeNote('Ideas', 'again', 'create'), /already exists/)
  await vault.writeNote('Ideas', '- two', 'append')
  assert.match((await vault.readNote('Ideas.md')).text, /- one\n\n- two/)

  await vault.remember('Prefers tea over coffee')
  assert.match(await vault.memory(), /Prefers tea over coffee/)

  await vault.logExchange('hello', 'Good evening.')
  const today = new Date().toISOString().slice(0, 10)
  const log = readFileSync(join(dir, 'JARVIS', 'Conversations', `${today}.md`), 'utf8')
  assert.match(log, /\*\*You:\*\* hello/)
  assert.match(log, /\*\*JARVIS:\*\* Good evening\./)
})

test('a read-only vault refuses writes', async () => {
  const dir = fresh()
  const vault = createVault(vaultConfig({ JARVIS_VAULT: dir, JARVIS_VAULT_WRITES: '0' }))
  await vault.init()
  await assert.rejects(vault.writeNote('X', 'y', 'create'), /switched off/)
})
