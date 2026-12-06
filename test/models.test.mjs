import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createModels, modelsConfig } from '../bridge/models.mjs'

test('off with no keys, and says which key a model needs', async () => {
  const m = createModels(modelsConfig({}))
  assert.equal(m.enabled, false)
  await assert.rejects(m.ask('openai/gpt-5', 'hi'), /OPENROUTER_API_KEY/)
})

test('routes through OpenRouter, Claude ids included when there is no Anthropic key', async (t) => {
  const seen = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    seen.push({ url, body: JSON.parse(init.body), auth: init.headers.authorization })
    return new Response(JSON.stringify({ choices: [{ message: { content: 'pong' } }] }), { status: 200 })
  })
  const m = createModels(modelsConfig({ OPENROUTER_API_KEY: 'k' }))
  assert.equal(await m.ask('openai/gpt-5', 'ping', 'be brief'), 'pong')
  assert.equal(await m.ask('claude-fable-5-2', 'ping'), 'pong')
  assert.equal(seen[0].body.model, 'openai/gpt-5')
  assert.deepEqual(seen[0].body.messages[0], { role: 'system', content: 'be brief' })
  assert.equal(seen[1].body.model, 'anthropic/claude-fable-5-2')
  assert.equal(seen[0].auth, 'Bearer k')
})

test('JARVIS_ANTHROPIC_API_KEY wins over ANTHROPIC_API_KEY', () => {
  const cfg = modelsConfig({ JARVIS_ANTHROPIC_API_KEY: 'a', ANTHROPIC_API_KEY: 'b' })
  assert.equal(cfg.anthropicKey, 'a')
})
