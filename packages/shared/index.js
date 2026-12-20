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
}
