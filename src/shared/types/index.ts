export type SessionStatus =
  | 'idle'
  | 'inspecting'
  | 'planning'
  | 'waiting_for_user'
  | 'executing'
  | 'verifying'
  | 'paused'
  | 'completed'
  | 'failed'
  | 'unsupported'
  | 'cancelled';

export type Role = 'user' | 'assistant' | 'system';
export interface ChatMessage {
  id: string;
  role: Role;
  content: string;
  createdAt: number;
  meta?: { kind?: 'status' | 'question' | 'approval' | 'error'; actionId?: string };
}

export interface ProviderSettings {
  provider: 'openai-compatible';
  baseURL: string;
  apiKey: string;
  model: string;
  temperature: number;
  maxOutputTokens: number;
  requestTimeoutMs: number;
}

export interface AgentSettings {
  maxActionsPerTask: number;
  maxPlanningTurns: number;
  maxRetriesPerAction: number;
  maxScrollActions: number;
  maxWaitMs: number;
  maxTaskDurationMs: number;
  maxSnapshotChars: number;
  maxNoProgressCycles: number;
  askBeforeConsequentialActions: boolean;
  approvalMode: 'strict' | 'smart';
  visualFallbackEnabled: boolean;
}

export interface AppearanceSettings { theme: 'system' | 'light' | 'dark'; density: 'comfortable' | 'compact'; reducedMotion: boolean; }
export interface Settings { provider: ProviderSettings; agent: AgentSettings; appearance: AppearanceSettings; setupComplete: boolean; }

export interface PageInfo { tabId: number; url: string; title: string; readyState?: string; }
export interface SnapshotElement {
  ref: string; role: string; name: string; tag: string; type?: string; value?: string;
  placeholder?: string; required?: boolean; disabled?: boolean; visible: boolean; enabled: boolean;
  checked?: boolean; options?: string[]; maxLength?: number; min?: string; max?: string; pattern?: string;
  description?: string; section?: string; frameId?: number;
}
export interface PageSnapshot {
  snapshotId: string; tabId: number; url: string; title: string; capturedAt: number;
  revision: number; hash: string; mainText: string; elements: SnapshotElement[]; truncated: boolean;
}

export interface ToolVerification { status: 'verified' | 'unverified' | 'failed'; evidence: string; }
export interface ToolResult<T = unknown> {
  success: boolean; actionId: string; changed?: boolean; data?: T; verification?: ToolVerification;
  error?: { code: string; message: string; recovery?: string; details?: unknown };
}

export type PermissionClass = 'read' | 'safe_write' | 'navigation' | 'consequential' | 'sensitive';
export interface ToolDefinition { name: string; description: string; permission: PermissionClass; }

export interface PendingApproval {
  id: string; actionName: string; argsSummary: string; target?: string; reason: string; createdAt: number;
}
export interface PendingQuestion {
  id: string; question: string; field?: string; reason?: string; expectedFormat?: string; createdAt: number;
}

export interface TaskPlanStep { id: string; description: string; status: 'pending'|'active'|'done'|'skipped'|'failed'; }
export interface TaskRuntime {
  taskId: string; instruction: string; status: SessionStatus; plan: TaskPlanStep[];
  actionsUsed: number; planningTurns: number; retriesUsed: number; noProgressCycles: number; scrollActions: number;
  startedAt: number; lastProgressAt: number; pendingApproval?: PendingApproval; pendingQuestion?: PendingQuestion;
  lastError?: { code: string; message: string; recovery: string; actionTaken?: string };
  lastSnapshot?: PageSnapshot; summary: string; facts: Record<string, string>;
}

export interface GeneralChatState {
  messages: ChatMessage[];
  includePage: boolean;
  busy: boolean;
}

export interface TabSession {
  sessionId: string; tabId: number; windowId: number; url: string; title: string;
  status: SessionStatus; conversation: ChatMessage[]; currentTask?: TaskRuntime;
  generalChat: GeneralChatState;
  createdAt: number; lastActivityAt: number;
}

export interface ProviderTestResult {
  ok: boolean; baseURL: boolean; apiKey: boolean; model: boolean; chat: boolean; toolCalling: boolean;
  structuredOutput: boolean; message: string; details?: string;
}

