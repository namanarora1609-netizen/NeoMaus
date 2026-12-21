// ---------------------------------------------------------------------------
// Driver interface — every agent engine plugs in behind this contract.
// Adding a new engine later (Claude, Ollama, a local model...) is one file
// in src/drivers/ plus a registerDriver() call in src/index.js.
// ---------------------------------------------------------------------------

/**
 * A Driver turns a conversation into a streamed assistant reply.
 *
 * Implement an object with:
 *   id:            string            unique engine id, e.g. "gemini"
 *   label:         string            human-readable name, e.g. "Google Gemini"
 *   defaultModel:  string            model used when a bot has none set
 *   listModels():  Promise<string[]>  model ids (or [] if not supported)
 *
 *   async *stream({ system, messages, model, signal })
 *     system:   string|null            system prompt for the bot
 *     messages: [{ role, content }]    'user' | 'assistant' history
 *     model:    string                 model id to use
 *     signal:   AbortSignal            fires when the client disconnects
 *     yields:   string                 text chunks ("tokens") as they arrive
 *
 * Throw an Error on failure; the harness converts it into a chat error event.
 */

export interface ChatMessage { role: 'user' | 'assistant'; content: string }

export interface StreamArgs {
  system: string | null
  messages: ChatMessage[]
  model: string
  signal: AbortSignal
  /** Extra runtime context: only the agent runner provides it (CLI drivers use it for tool cards). */
  meta?: { thread?: any; bot?: any; assistantMessage?: unknown; logTool?: (tool: string, args: unknown, output?: string) => void }
}

export interface Driver {
  id: string
  label: string
  defaultModel: string
  /** CLI driver metadata: present only for external coding CLIs. */
  cli?: { bin: string; installHint: string; detect: () => boolean }
  listModels?: () => Promise<string[]>
  /** Tool ids the driver supports (merged with per-bot permissions). */
  tools?: string[]
  stream: (args: StreamArgs) => AsyncIterable<string>
}

const drivers = new Map<string, Driver>()

export function registerDriver(driver: Driver) {
  for (const key of ['id', 'label', 'defaultModel', 'stream']) {
    if ((driver as unknown as Record<string, unknown>)[key] === undefined) {
      throw new Error(`Driver "${driver.id ?? 'unknown'}" is missing required field: ${key}`)
    }
  }
  drivers.set(driver.id, driver)
}

export function getDriver(id: string): Driver {
  const driver = drivers.get(id)
  if (!driver) throw new Error(`Unknown driver: ${id} (available: ${[...drivers.keys()].join(', ')})`)
  return driver
}

export function listDrivers() {
  return [...drivers.values()].map((d: Driver) => ({
    id: d.id,
    label: d.label,
    defaultModel: d.defaultModel,
    ...(d.cli
      ? { cli: { bin: d.cli.bin, installHint: d.cli.installHint, detected: d.cli.detect() } }
      : {}),
  }))
}
