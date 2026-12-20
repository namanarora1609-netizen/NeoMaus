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

const drivers = new Map()

export function registerDriver(driver) {
  for (const key of ['id', 'label', 'defaultModel', 'stream']) {
    if (driver[key] === undefined) {
      throw new Error(`Driver "${driver.id ?? 'unknown'}" is missing required field: ${key}`)
    }
  }
  drivers.set(driver.id, driver)
}

export function getDriver(id) {
  const driver = drivers.get(id)
  if (!driver) throw new Error(`Unknown driver: ${id} (available: ${[...drivers.keys()].join(', ')})`)
  return driver
}

export function listDrivers() {
  return [...drivers.values()].map((d) => ({
    id: d.id,
    label: d.label,
    defaultModel: d.defaultModel,
    ...(d.cli
      ? { cli: { bin: d.cli.bin, installHint: d.cli.installHint, detected: d.cli.detect() } }
      : {}),
  }))
}
