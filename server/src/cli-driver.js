// ---------------------------------------------------------------------------
// CLI drivers (Phase 5) — run external coding CLIs as agent engines.
//
// A generic base spawns the CLI binary and streams its stdout into the chat
// thread; concrete adapters map each CLI's flags and output shape:
//   gemini-cli  → gemini -p "<prompt>" [--yolo] [-m model]
//   opencode    → opencode run [-m model] "<prompt>"
//   claude-code → claude -p "<prompt>" --output-format stream-json --verbose
//                 [--permission-mode plan|acceptEdits|bypassPermissions]
//
// CLIs manage their own tools/approvals internally, so their tool-use lines
// are surfaced as informational tool cards (status "done", no broker pause)
// while the approval mode is mapped per CLI (e.g. gemini --yolo, claude
// --permission-mode). Per-bot overrides live in bot.cli_options:
//   { bin, cwd, approval_mode, extra_args, env }
// Binary lookup order: cli_options.bin → NEOMAUS_CLI_<ID>_BIN → PATH.
// ---------------------------------------------------------------------------
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { logActivity } from './db.js'

// Resolve a binary name against PATH (no shell, no output).
function whichBin(name) {
  const dirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean)
  for (const dir of dirs) {
    const p = path.join(dir, name)
    try {
      fs.accessSync(p, fs.constants.X_OK)
      if (fs.statSync(p).isFile()) return p
    } catch {
      /* keep looking */
    }
  }
  return null
}

function buildPrompt(system, messages) {
  const hist = messages.map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.content}`).join('\n\n')
  return `${system ? `[System instructions] ${system}\n\n` : ''}${hist}`
}

function splitExtras(str) {
  return String(str || '').split(/\s+/).filter(Boolean)
}

// Generic CLI stream: spawn, pipe stdout tokens, collect stderr, fail recoverably.
async function* streamCli({ bin, args, cwd, env, signal, meta, parseLine }) {
  const child = spawn(bin, args, { cwd: cwd || undefined, env, stdio: ['ignore', 'pipe', 'pipe'] })
  const onAbort = () => child.kill('SIGTERM')
  signal?.addEventListener('abort', onAbort, { once: true })

  let stderr = ''
  child.stderr.on('data', (d) => { stderr += d })
  // ENOENT etc. surface as an 'error' event; without a listener Node crashes.
  let spawnErr = null
  child.on('error', (e) => { spawnErr = e })
  try {
    let buffer = ''
    for await (const chunk of child.stdout) {
      buffer += chunk.toString()
      let idx
      while ((idx = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, idx)
        buffer = buffer.slice(idx + 1)
        if (!line.trim()) continue
        if (parseLine) {
          let evt = null
          try { evt = JSON.parse(line) } catch { /* not JSON — pass through as text */ }
          if (evt) {
            const out = parseLine(evt)
            if (out?.tool) meta?.logTool?.(out.tool, out.args, out.output)
            if (out?.text) yield out.text
            continue
          }
        }
        yield line
      }
    }
    if (buffer.trim()) yield buffer
  } finally {
    signal?.removeEventListener('abort', onAbort)
  }

  const code = await new Promise((resolve) => child.on('close', resolve))
  if (spawnErr) throw spawnErr
  if (stderr.trim()) {
    try { logActivity(meta?.bot?.id ?? null, meta?.thread?.id ?? null, 'cli', `stderr from ${path.basename(bin)}`, stderr) } catch { /* non-fatal */ }
  }
  if (code !== 0 && !signal?.aborted) {
    throw new Error(`${path.basename(bin)} CLI exited with code ${code}${stderr ? `: ${stderr.slice(-400)}` : ''}`)
  }
}

function makeCliDriver(app) {
  return {
    id: app.id,
    label: app.label,
    defaultModel: app.defaultModel,
    cli: { bin: app.bin, installHint: app.installHint, detect: () => !!whichBin(app.bin) },
    async *stream({ system, messages, model, signal, meta }) {
      const opts = (() => {
        const raw = meta?.bot?.cli_options
        if (!raw) return {}
        try { return typeof raw === 'string' ? JSON.parse(raw) : raw } catch { return {} }
      })()
      const bin = opts.bin || process.env[`NEOMAUS_CLI_${app.id.toUpperCase().replace(/-/g, '_')}_BIN`] || whichBin(app.bin)
      if (!bin) throw new Error(`${app.bin} CLI not found on PATH — install it with: ${app.installHint} (or set cli_options.bin)`)
      const prompt = buildPrompt(system, messages)
      yield* streamCli({
        bin,
        args: app.buildArgs({ prompt, model: model || app.defaultModel, opts }),
        cwd: opts.cwd,
        env: { ...process.env, ...(opts.env && typeof opts.env === 'object' ? opts.env : {}) },
        signal,
        meta,
        parseLine: app.parseLine,
      })
    },
  }
}

export const CLI_APPS = [
  {
    id: 'gemini-cli',
    label: 'Gemini CLI (google-gemini/gemini-cli)',
    bin: 'gemini',
    defaultModel: 'gemini-2.5-pro',
    installHint: 'npm i -g @google/gemini-cli',
    buildArgs: ({ prompt, model, opts }) => [
      ...(model ? ['-m', model] : []),
      ...(opts.approval_mode === 'auto' ? ['--yolo'] : []),
      '-p', prompt,
      ...splitExtras(opts.extra_args),
    ],
    // Plain-text output; no structured line parsing.
    parseLine: null,
  },
  {
    id: 'opencode',
    label: 'OpenCode CLI (sst/opencode)',
    bin: 'opencode',
    defaultModel: '',
    installHint: 'npm i -g opencode-ai@latest',
    buildArgs: ({ prompt, model, opts }) => [
      'run',
      ...(model ? ['-m', model] : []),
      prompt,
      ...splitExtras(opts.extra_args),
    ],
    parseLine: null,
  },
  {
    id: 'claude-code',
    label: 'Claude Code CLI (Anthropic claude)',
    bin: 'claude',
    defaultModel: '',
    installHint: 'npm i -g @anthropic-ai/claude-code',
    buildArgs: ({ prompt, model, opts }) => [
      '-p', prompt,
      '--output-format', 'stream-json',
      '--verbose',
      ...(model ? ['--model', model] : []),
      ...(opts.approval_mode === 'auto'
        ? ['--permission-mode', 'bypassPermissions']
        : opts.approval_mode === 'acceptEdits'
          ? ['--permission-mode', 'acceptEdits']
          : ['--permission-mode', 'plan']),
      ...splitExtras(opts.extra_args),
    ],
    // stream-json: one JSON object per line (init / assistant / result).
    parseLine: (evt) => {
      if (evt.type !== 'assistant' || !Array.isArray(evt.message?.content)) return null
      let text = ''
      let toolEvt = null
      for (const item of evt.message.content) {
        if (item.type === 'text') text += item.text
        if (item.type === 'tool_use') {
          toolEvt = { tool: item.name, args: item.input ?? {}, output: '' }
        }
      }
      return { text, ...(toolEvt ? { tool: toolEvt.tool, args: toolEvt.args } : {}) }
    },
  },
]

export function makeCliDrivers() {
  return CLI_APPS.map(makeCliDriver)
}
