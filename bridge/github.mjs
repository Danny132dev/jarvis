/**
 * GitHub, through its REST API, with a personal access token.
 *
 *   GITHUB_TOKEN=github_pat_...    a fine-grained or classic token
 *
 * Reads run freely: who you are, your repositories, notifications, pull
 * requests waiting on you, issues, files and commits. The two tools that change
 * anything — opening an issue and commenting — are only built when writes are
 * on (JARVIS_ALLOW_WRITES=1 or JARVIS_GITHUB_WRITES=1), the same way the browser
 * server withholds its acting tools.
 */

import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk'
import { z } from 'zod'

const API = 'https://api.github.com'
const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/

export function githubConfig(env = process.env, allowWrites = false) {
  const token = env.GITHUB_TOKEN?.trim() || env.JARVIS_GITHUB_TOKEN?.trim() || null
  return {
    token,
    writes: Boolean(token) && (allowWrites || env.JARVIS_GITHUB_WRITES === '1'),
  }
}

export function createGithub(cfg) {
  if (!cfg.token) return { enabled: false, cfg }

  async function gh(path, { method = 'GET', body, raw = false } = {}) {
    const res = await fetch(path.startsWith('http') ? path : API + path, {
      method,
      headers: {
        authorization: `Bearer ${cfg.token}`,
        accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28',
        'user-agent': 'jarvis-assistant',
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20_000),
    })
    if (!res.ok) {
      let detail = ''
      try {
        detail = (await res.json()).message ?? ''
      } catch {
        /* not json */
      }
      throw new Error(`GitHub ${res.status}${detail ? `: ${detail}` : ''}`)
    }
    if (res.status === 204) return null
    return raw ? res.text() : res.json()
  }

  const repoArg = (repo) => {
    if (!REPO.test(repo ?? '')) throw new Error('repo must look like owner/name')
    return repo
  }

  let me = null
  const whoami = async () => (me ??= await gh('/user'))

  /** The summary the dashboard shows, cached for a minute. */
  let overviewCache = { at: 0, data: null }
  async function overview() {
    if (Date.now() - overviewCache.at < 60_000 && overviewCache.data) return overviewCache.data
    const user = await whoami()
    const [notifications, review, mine, repos] = await Promise.all([
      gh('/notifications?per_page=15').catch(() => []),
      gh(`/search/issues?q=${encodeURIComponent(`is:open is:pr review-requested:${user.login} archived:false`)}&per_page=10`).catch(() => ({ items: [] })),
      gh(`/search/issues?q=${encodeURIComponent(`is:open is:pr author:${user.login} archived:false`)}&per_page=10`).catch(() => ({ items: [] })),
      gh('/user/repos?sort=pushed&per_page=10').catch(() => []),
    ])
    const pr = (i) => ({
      title: i.title,
      url: i.html_url,
      repo: i.repository_url?.split('/').slice(-2).join('/'),
      number: i.number,
      updated: i.updated_at,
    })
    const data = {
      user: { login: user.login, name: user.name, avatar: user.avatar_url, url: user.html_url },
      notifications: notifications.map((n) => ({
        title: n.subject?.title,
        type: n.subject?.type,
        repo: n.repository?.full_name,
        reason: n.reason,
        updated: n.updated_at,
        url: n.repository?.html_url,
      })),
      reviewRequested: (review.items ?? []).map(pr),
      myPullRequests: (mine.items ?? []).map(pr),
      repos: repos.map((r) => ({ name: r.full_name, url: r.html_url, pushed: r.pushed_at, private: r.private })),
    }
    overviewCache = { at: Date.now(), data }
    return data
  }

  return { enabled: true, cfg, gh, repoArg, whoami, overview }
}

const ok = (value) => ({
  content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 1) }],
})
const guard = (fn) => async (args) => {
  try {
    return await fn(args)
  } catch (err) {
    return { isError: true, content: [{ type: 'text', text: `GitHub error: ${err?.message ?? err}` }] }
  }
}

export function githubServer(github) {
  const { gh, repoArg } = github
  const tools = [
    tool(
      'github_overview',
      'The user\'s GitHub at a glance: who they are, unread notifications, pull requests ' +
        'waiting on their review, their own open pull requests and recently pushed repos.',
      {},
      guard(async () => ok(await github.overview())),
    ),
    tool(
      'github_list_repos',
      'List the user\'s repositories, most recently pushed first.',
      { limit: z.number().int().min(1).max(100).optional() },
      guard(async ({ limit }) => {
        const repos = await gh(`/user/repos?sort=pushed&per_page=${limit ?? 30}`)
        return ok(repos.map((r) => `${r.full_name}${r.private ? ' (private)' : ''} — ${r.description ?? ''} · pushed ${r.pushed_at}`).join('\n'))
      }),
    ),
    tool(
      'github_search_issues',
      'Search issues and pull requests with GitHub search syntax, e.g. ' +
        '"is:open is:pr author:@me" or "repo:owner/name is:issue label:bug".',
      { query: z.string(), limit: z.number().int().min(1).max(50).optional() },
      guard(async ({ query, limit }) => {
        const q = query.replace(/@me\b/g, (await github.whoami()).login)
        const r = await gh(`/search/issues?q=${encodeURIComponent(q)}&per_page=${limit ?? 15}`)
        return ok(
          (r.items ?? [])
            .map((i) => `${i.repository_url.split('/').slice(-2).join('/')}#${i.number} [${i.state}] ${i.title} — ${i.html_url}`)
            .join('\n') || 'Nothing found.',
        )
      }),
    ),
    tool(
      'github_get_issue',
      'Read one issue or pull request, with its body and latest comments.',
      { repo: z.string().describe('owner/name'), number: z.number().int() },
      guard(async ({ repo, number }) => {
        repoArg(repo)
        const [issue, comments] = await Promise.all([
          gh(`/repos/${repo}/issues/${number}`),
          gh(`/repos/${repo}/issues/${number}/comments?per_page=20`),
        ])
        return ok({
          title: issue.title,
          state: issue.state,
          author: issue.user?.login,
          url: issue.html_url,
          pull_request: Boolean(issue.pull_request),
          body: issue.body,
          comments: comments.map((c) => ({ author: c.user?.login, at: c.created_at, body: c.body })),
        })
      }),
    ),
    tool(
      'github_list_pulls',
      'List open pull requests in one repository.',
      { repo: z.string().describe('owner/name') },
      guard(async ({ repo }) => {
        repoArg(repo)
        const pulls = await gh(`/repos/${repo}/pulls?state=open&per_page=30`)
        return ok(pulls.map((p) => `#${p.number} ${p.title} — ${p.user?.login} · ${p.head?.ref} → ${p.base?.ref}`).join('\n') || 'No open pull requests.')
      }),
    ),
    tool(
      'github_read_file',
      'Read a file (or list a directory) from a repository.',
      { repo: z.string().describe('owner/name'), path: z.string().optional(), ref: z.string().optional() },
      guard(async ({ repo, path, ref }) => {
        repoArg(repo)
        const p = (path ?? '').replace(/^\/+/, '').split('/').map(encodeURIComponent).join('/')
        const url = `/repos/${repo}/contents/${p}${ref ? `?ref=${encodeURIComponent(ref)}` : ''}`
        const meta = await gh(url)
        if (Array.isArray(meta)) return ok(meta.map((e) => `${e.type === 'dir' ? '📁' : '📄'} ${e.path}`).join('\n'))
        const text = await gh(url, { raw: true })
        return ok(text.length > 60_000 ? text.slice(0, 60_000) + '\n… (truncated)' : text)
      }),
    ),
    tool(
      'github_recent_commits',
      'Recent commits on a repository branch.',
      { repo: z.string().describe('owner/name'), branch: z.string().optional() },
      guard(async ({ repo, branch }) => {
        repoArg(repo)
        const commits = await gh(`/repos/${repo}/commits?per_page=15${branch ? `&sha=${encodeURIComponent(branch)}` : ''}`)
        return ok(commits.map((c) => `${c.sha.slice(0, 7)} ${c.commit.message.split('\n')[0]} — ${c.commit.author?.name}, ${c.commit.author?.date}`).join('\n'))
      }),
    ),
  ]

  if (github.cfg.writes) {
    tools.push(
      tool(
        'github_create_issue',
        'Open a new issue. Say what you are about to file before calling this.',
        { repo: z.string().describe('owner/name'), title: z.string(), body: z.string().optional() },
        guard(async ({ repo, title, body }) => {
          repoArg(repo)
          const issue = await gh(`/repos/${repo}/issues`, { method: 'POST', body: { title, body } })
          return ok(`Opened ${repo}#${issue.number}: ${issue.html_url}`)
        }),
      ),
      tool(
        'github_comment',
        'Comment on an issue or pull request.',
        { repo: z.string().describe('owner/name'), number: z.number().int(), body: z.string() },
        guard(async ({ repo, number, body }) => {
          repoArg(repo)
          const c = await gh(`/repos/${repo}/issues/${number}/comments`, { method: 'POST', body: { body } })
          return ok(`Commented: ${c.html_url}`)
        }),
      ),
    )
  }

  return createSdkMcpServer({
    name: 'jarvis_github',
    version: '1.0.0',
    instructions: 'The user\'s GitHub account.',
    tools,
  })
}
