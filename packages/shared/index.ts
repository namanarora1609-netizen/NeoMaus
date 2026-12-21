// Shared constants between the harness server, the chat UI and (later) the desktop shell.

export const APP_NAME = 'NeoMaus'
export const DATA_DIR_NAME = '.neomaus'
export const SERVER_HOST = '127.0.0.1'
export const SERVER_PORT_DEFAULT = 8799

// WebSocket event types pushed by the harness server.
export const WS_EVENTS = {
  TOKEN: 'token', // { threadId, messageId, text }
  DONE: 'done', //   { threadId, messageId, content }
  ERROR: 'error', // { threadId, messageId?, error }
  TOOL: 'tool', //   { threadId, toolCall: { id, tool, args, status, needsApproval, result } }
  REPLACE: 'replace', // { threadId, messageId, content } — swap the streamed text (tool markers stripped)
}

// Tool-call states (mirrored in tool_calls.status).
export const TOOL_STATUS = {
  PENDING: 'pending', // waiting on the permission broker (approval card is live)
  APPROVED: 'approved', // user approved, executing
  DENIED: 'denied', // user rejected -> "user denied" result, run continues
  DONE: 'done',
  FAILED: 'failed',
}

// Per-bot tool permission modes.
export const TOOL_MODES = {
  OFF: 'off', // tool hidden from the bot entirely
  ASK: 'ask', // permission broker shows an approval card first
  AUTO: 'auto', // runs without approval
}
