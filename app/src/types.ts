// Shared UI-side types (mirror of the server's DB layer shapes, as returned by the REST API).
export interface BotUI { id: number; name: string; avatar: string; system_prompt: string; engine: string; model: string; tool_permissions: string; cli_options?: string | null; created_at?: string }
export interface ThreadUI { id: number; bot_id: number; title: string; created_at: string }
export interface MsgUI { id: number; role: 'user' | 'assistant'; content: string; created_at: string }
export interface ToolCallUI { id: number; tool: string; args?: unknown; args_json?: string; status: string; result?: string | null; needsApproval?: boolean; created_at?: string }
export interface DriverUI { id: string; label: string; defaultModel: string; tools?: string[]; cli?: { bin: string; installHint: string; detected?: boolean } }
export interface ActivityRowUI { id: number; kind: string; summary: string; detail: string | null; created_at: string }
export interface CredentialUI { id: number; name: string; updatedAt: string }
export interface HookUI { id: string; name: string; hit_count: number; last_used_at: string | null; enabled: number }
export interface ScheduleUI { id: number; name: string; kind: 'interval' | 'cron'; spec: string; prompt: string; enabled: number; next_run_at: string | null }
export interface ParsedScheduleUI { kind: string; spec: string; label: string }
export interface MemoryUI { id: number; content: string }
export type TimelineItem = { kind: 'msg'; id: number; msg: MsgUI } | { kind: 'tool'; id: number; call: ToolCallUI }
