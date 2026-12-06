/**
 * Every other AI model, as a tool JARVIS can call.
 *
 * JARVIS himself runs on Claude (Fable 5.2 by default). This server lets him
 * hand a question to any other model and bring the answer back: a second
 * opinion, a model that is better at something, or a straight comparison.
 *
 *   JARVIS_ANTHROPIC_API_KEY Claude models (claude-fable-5-2, claude-opus-5-5,
 *                            claude-sonnet-5-5, claude-haiku-5-5, …), called
 *                            through the Anthropic SDK.
 *   OPENROUTER_API_KEY=...   everything else — OpenAI, Google, Meta, xAI,
 *                            Mistral, DeepSeek, Qwen and hundreds more — through
 *                            openrouter.ai. Also used for Claude models when no
 *                            Anthropic key is set.
 *
 * Either key alone is enough to turn the server on.
 */

import Anthropic from '@anthropic-ai/sdk'
import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk'
import { z } from 'zod'

const OPENROUTER = 'https://openrouter.ai/api/v1'

export function modelsConfig(env = process.env) {
  return {
    // JARVIS_ANTHROPIC_API_KEY first: a plain ANTHROPIC_API_KEY is also read by
    // the Claude Code CLI, and would move JARVIS's own brain off your login.
    anthropicKey: env.JARVIS_ANTHROPIC_API_KEY?.trim() || env.ANTHROPIC_API_KEY?.trim() || null,
    openrouterKey: env.OPENROUTER_API_KEY?.trim() || null,
  }
}

const isClaude = (model) => /^(anthropic\/)?claude-/i.test(model)

export function createModels(cfg = modelsConfig()) {
  const enabled = Boolean(cfg.anthropicKey || cfg.openrouterKey)
  const anthropic = cfg.anthropicKey ? new Anthropic({ apiKey: cfg.anthropicKey }) : null

  async function askClaude(model, prompt, system) {
    const id = model.replace(/^anthropic\//i, '')
    const fable = /^claude-(fable|mythos)-5/.test(id)
    // Streaming, so a long answer can't hit the request timeout. Fable and the
    // current Opus/Sonnet get server-side refusal fallbacks.
    const stream = anthropic.beta.messages.stream({
      model: id,
      max_tokens: 32000,
      ...(system ? { system } : {}),
      ...(fable || /^claude-(opus-5|sonnet-5-5)/.test(id)
        ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' }
        : {}),
      messages: [{ role: 'user', content: prompt }],
    })
    const msg = await stream.finalMessage()
    if (msg.stop_reason === 'refusal') {
      return `${id} declined to answer${msg.stop_details?.category ? ` (${msg.stop_details.category})` : ''}.`
    }
    const text = msg.content
      .filter((b) => b.type === 'text')
      .map((b) => b.text)
      .join('')
    return msg.model && msg.model !== id ? `${text}\n\n(answered by ${msg.model})` : text
  }

  async function askOpenRouter(model, prompt, system) {
    const id = isClaude(model) && !model.includes('/') ? `anthropic/${model}` : model
    const res = await fetch(`${OPENROUTER}/chat/completions`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${cfg.openrouterKey}`,
        'content-type': 'application/json',
        'x-title': 'JARVIS',
      },
      body: JSON.stringify({
        model: id,
        messages: [...(system ? [{ role: 'system', content: system }] : []), { role: 'user', content: prompt }],
      }),
      signal: AbortSignal.timeout(300_000),
    })
    const body = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(body?.error?.message ?? `OpenRouter ${res.status}`)
    return body.choices?.[0]?.message?.content ?? '(empty answer)'
  }

  async function ask(model, prompt, system) {
    if (isClaude(model) && anthropic) return askClaude(model, prompt, system)
    if (cfg.openrouterKey) return askOpenRouter(model, prompt, system)
    throw new Error(
      isClaude(model)
        ? 'no ANTHROPIC_API_KEY or OPENROUTER_API_KEY is set'
        : 'non-Claude models need OPENROUTER_API_KEY',
    )
  }

  let catalogue = { at: 0, list: [] }
  async function list(filter = '') {
    const out = []
    if (anthropic) {
      for await (const m of anthropic.models.list()) out.push({ id: m.id, name: m.display_name, via: 'anthropic' })
    }
    if (cfg.openrouterKey) {
      if (Date.now() - catalogue.at > 3_600_000) {
        const res = await fetch(`${OPENROUTER}/models`, { signal: AbortSignal.timeout(20_000) })
        const body = await res.json()
        catalogue = { at: Date.now(), list: (body.data ?? []).map((m) => ({ id: m.id, name: m.name, via: 'openrouter' })) }
      }
      out.push(...catalogue.list)
    }
    const f = filter.toLowerCase()
    return f ? out.filter((m) => `${m.id} ${m.name}`.toLowerCase().includes(f)) : out
  }

  return {
    enabled,
    cfg,
    ask,
    list,
    status: () => ({ enabled, anthropic: Boolean(anthropic), openrouter: Boolean(cfg.openrouterKey) }),
  }
}

export function modelsServer(models) {
  return createSdkMcpServer({
    name: 'jarvis_models',
    version: '1.0.0',
    instructions: 'Ask any other AI model a question.',
    tools: [
      tool(
        'ask_model',
        'Send a prompt to another AI model and get its answer. Use this when the user ' +
          'asks for a specific model ("ask GPT…", "what does Gemini think", "compare ' +
          'Fable and Grok"), wants a second opinion, or a task suits another model. ' +
          'Claude ids: claude-fable-5-2, claude-opus-5-5, claude-sonnet-5-5, claude-haiku-5-5. ' +
          'Other models use OpenRouter ids such as openai/gpt-5, google/gemini-3-pro, ' +
          'x-ai/grok-4, meta-llama/llama-4-maverick, deepseek/deepseek-r1 — call ' +
          'list_models first if you are unsure of an id. The other model sees only the ' +
          'prompt you send, so include the context it needs.',
        {
          model: z.string().describe('Model id, e.g. claude-fable-5-2 or openai/gpt-5'),
          prompt: z.string(),
          system: z.string().optional().describe('Optional system prompt for that model'),
        },
        async ({ model, prompt, system }) => {
          try {
            return { content: [{ type: 'text', text: await models.ask(model, prompt, system) }] }
          } catch (err) {
            return { isError: true, content: [{ type: 'text', text: `${model}: ${err?.message ?? err}` }] }
          }
        },
      ),
      tool(
        'list_models',
        'List the AI models available to ask_model, optionally filtered (e.g. "gpt", "gemini", "claude").',
        { filter: z.string().optional() },
        async ({ filter }) => {
          try {
            const all = await models.list(filter ?? '')
            const shown = all.slice(0, 80)
            return {
              content: [
                {
                  type: 'text',
                  text:
                    shown.map((m) => `${m.id} — ${m.name} (${m.via})`).join('\n') +
                    (all.length > shown.length ? `\n… and ${all.length - shown.length} more; narrow the filter.` : ''),
                },
              ],
            }
          } catch (err) {
            return { isError: true, content: [{ type: 'text', text: String(err?.message ?? err) }] }
          }
        },
      ),
    ],
  })
}
