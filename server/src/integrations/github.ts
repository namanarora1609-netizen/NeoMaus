// ---------------------------------------------------------------------------
// Connected apps (Phase 3). One module per app under integrations/; each
// exports { id, label, tools: [ {id, label, description, risky, argsExample, run} ] }.
// Registering a new app = dropping a module here and adding it to APPS.
// Tools run through the same per-bot permission gating as built-in tools.
// ---------------------------------------------------------------------------
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { getSecret } from '../credentials.ts'

const GITHUB_API = 'https://api.github.com'

async function githubToken() {
  return (await getSecret('github_pat', 'GITHUB_TOKEN')) || null
}

async function gh(path: string, init: Record<string, unknown> = {}, token?: string | null) {
  const headers = {
    accept: 'application/vnd.github+json',
    'user-agent': 'NeoMaus/0.3 (local desktop agent)',
    ...(token ? { authorization: `Bearer ${token}` } : {}),
  }
  const res = await fetch(`${GITHUB_API}${path}`, { ...init, headers })
  if (!res.ok) {
    const detail = await res.text().catch(() => '')
    throw new Error(`GitHub API ${res.status}: ${detail.slice(0, 200)}`)
  }
  return res.json()
}

// Reads a PAT from the write-only vault, never logs or returns it.
export const githubIntegration = {
  id: 'github',
  label: 'GitHub',
  // The PAT itself can be saved through the UI (credential name: github_pat)
  // or via env GITHUB_TOKEN. Public repos also work without any token.
  async status() {
    const token = await githubToken()
    const envFile = path.join(os.homedir(), '.neomaus', 'github_pat.txt')
    return { connected: Boolean(token || (fs.existsSync(envFile) && fs.readFileSync(envFile, 'utf8').trim())), auth: token ? 'token' : 'public' }
  },
  tools: [
    {
      id: 'github_list_issues',
      label: 'GitHub issues',
      description: 'List issues in a GitHub repository.',
      risky: false,
      argsExample: { owner: 'octocat', repo: 'hello-world', state: 'open' },
      async run({ owner, repo, state = 'open', limit = 10 }: { owner?: string; repo?: string; state?: string; limit?: number }) {
        if (!owner || !repo) throw new Error('args.owner and args.repo are required')
        const token = await githubToken()
        const issues = await gh(
          `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues?state=${encodeURIComponent(state)}&per_page=${Math.min(Number(limit) || 10, 30)}`,
          {},
          token
        )
        const list = issues.filter((i: any) => !i.pull_request)
        if (!list.length) return 'no open issues.'
        return list.map((i: any) => `#${i.number} ${i.title} — ${i.state}, by ${i.user?.login ?? 'unknown'}`).join('\n')
      },
    },
    {
      id: 'github_get_repo',
      label: 'GitHub repo info',
      description: 'Get basic info about a GitHub repository (stars, description, default branch).',
      risky: false,
      argsExample: { owner: 'octocat', repo: 'hello-world' },
      async run({ owner, repo }: { owner: string; repo: string }) {
        if (!owner || !repo) throw new Error('args.owner and args.repo are required')
        const token = await githubToken()
        const r = await gh(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`, {}, token)
        return `${r.full_name} — ${r.description ?? '(no description)'} · ★ ${r.stargazers_count} · default branch: ${r.default_branch}`
      },
    },
  ],
}

export const APPS = [githubIntegration]

export function listIntegrations() {
  return APPS.map((a) => ({ id: a.id, label: a.label, tools: a.tools.map(({ id, label, description, risky, argsExample }) => ({ id, label, description, risky, argsExample })) }))
}

/** Flat map of app tools keyed by tool id, ready to merge into the registry. */
export function integrationToolMap() {
  const map: Record<string, unknown> = {}
  for (const app of APPS) for (const tool of app.tools) (map as Record<string, unknown>)[tool.id] = tool
  return map
}
