// Integration registry — one module per connected app (see github.js for the
// interface). Add a new app by exporting { id, label, tools } and listing it here.
import { githubIntegration } from './github.ts'

export const APPS = [githubIntegration]

export function listIntegrations() {
  return APPS.map((a) => ({
    id: a.id,
    label: a.label,
    tools: a.tools.map(({ id, label, description, risky, argsExample }) => ({ id, label, description, risky, argsExample })),
  }))
}

/** Flat map of app tools keyed by tool id, ready to merge into the tool registry. */
export function integrationToolMap() {
  const map: Record<string, unknown> = {}
  for (const app of APPS) for (const tool of app.tools) map[tool.id] = tool
  return map
}
