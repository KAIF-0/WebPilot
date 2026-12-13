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

export type AgentIntentType = 'research' | 'action' | 'hybrid' | 'page_read' | 'general' | 'clarification_required' | 'unsupported';
export interface IntentClassification {
  type: AgentIntentType;
  originalRequest: string;
  objectives: string[];
  requiresBrowser: boolean;
  requiresPageInteraction: boolean;
  requiresExternalResearch: boolean;
  requiresUserInput: boolean;
  explanation: string;
  confidence: number;
}

export type PlanStepStatus = 'pending' | 'running' | 'completed' | 'failed' | 'skipped' | 'blocked';
export type PlanStepKind = 'inspect' | 'navigate' | 'extract' | 'verify' | 'synthesize' | 'act' | 'ask_user' | 'research';
export interface PlanStep {
  id: string;
  description: string;
  objective: string;
  kind?: PlanStepKind;
  requiredTools: string[];
  expectedResult: string;
  verificationCriteria: string[];
  dependencies: string[];
  status: PlanStepStatus;
}
export interface Strategy { id: string; name: string; description: string; whenToUse?: string; }
export interface ExecutionPlan {
  taskId: string;
  intent: IntentClassification;
  goal: string;
  successCriteria: string[];
  assumptions: string[];
  steps: PlanStep[];
  alternativeStrategies: Strategy[];
  requiredCapabilities: string[];
  risks: string[];
  estimatedComplexity: 'low' | 'medium' | 'high';
}

export interface FindingSource { url: string; pageTitle: string; evidenceText: string; observedAt: number; }
export type FindingStatus = 'verified' | 'unverified' | 'contradictory' | 'rejected';
export interface Finding {
  id: string;
  objectiveId: string;
  key?: string;
  value: unknown;
  status: FindingStatus;
  source: FindingSource;
  confidence: number;
  verificationNotes: string[];
}

export type AgentDecisionType = 'CONTINUE' | 'OBSERVE' | 'NAVIGATE' | 'EXTRACT' | 'REINSPECT' | 'REPLAN' | 'BACKTRACK' | 'TRY_ALTERNATIVE' | 'VERIFY' | 'SAVE_FINDING' | 'ASK_USER' | 'COMPLETE' | 'REJECT';
export interface AgentDecision {
  decision: AgentDecisionType;
  reason: string;
  observation: string;
  nextAction: string;
  objectiveId?: string;
  tool?: string;
  args?: Record<string, unknown>;
  expectedOutcome?: string;
  evidenceNeeded?: string;
  confidence?: number;
  at?: number;
}

export interface ActionRecord {
  id: string;
  at: number;
  tool: string;
  argsSummary?: string;
  success: boolean;
  changed?: boolean;
  evidence?: string;
  errorCode?: string;
}

export interface StepVerification {
  stepId: string;
  status: 'verified' | 'unverified' | 'failed';
  evidence: string;
  at: number;
}

export type CapabilityCategory = 'navigation' | 'perception' | 'interaction' | 'extraction' | 'research' | 'verification' | 'recovery' | 'file_handling';
export interface AgentCapability {
  name: string;
  description: string;
  category: CapabilityCategory;
  available: boolean;
  requiredPermissions: string[];
  inputSchema?: unknown;
  outputSchema?: unknown;
  limitations: string[];
}

export interface SkillSpec {
  id: string;
  name: string;
  description: string;
  whenToUse: string;
  requiredTools: string[];
  limitations: string[];
  instructions: string[];
  doNotUseWhen?: string[];
}

export interface TaskCheckpoint {
  id: string;
  at: number;
  stepId?: string;
  url?: string;
  note: string;
  snapshotHash?: string;
}

export interface AgentTaskState {
  taskId: string;
  sessionId: string;
  tabId: number;
  originalRequest: string;
  intent?: IntentClassification;
  objectives: string[];
  successCriteria: string[];
  currentPlan?: ExecutionPlan;
  planVersion: number;
  completedStepIds: string[];
  failedStepIds: string[];
  failedStrategies: string[];
  visitedPages: Array<{ url: string; title: string; at: number }>;
  navigationHistory: Array<{ url: string; at: number; reason?: string }>;
  findings: Finding[];
  pendingUserQuestions: string[];
  pendingApprovalIds: string[];
  currentAction?: string;
  lastObservation?: string;
  executionBudget: { maxActions: number; maxPlanningTurns: number; maxDurationMs: number; actionsUsed: number; planningTurnsUsed: number };
  recoveryHistory: Array<{ at: number; issue: string; recovery: string; code?: string }>;
  checkpoints: TaskCheckpoint[];
  decisions: AgentDecision[];
  actionHistory?: ActionRecord[];
  stepVerifications?: StepVerification[];
  modelCalls?: number;
  lastErrorCode?: string;
  pendingVerification?: { kind: 'opened_result' | 'post_navigation' | 'evidence'; reason: string; url?: string; at: number };
}

export interface TaskRuntime {
  taskId: string; instruction: string; status: SessionStatus; plan: TaskPlanStep[];
  actionsUsed: number; planningTurns: number; retriesUsed: number; noProgressCycles: number; scrollActions: number;
  startedAt: number; lastProgressAt: number; pendingApproval?: PendingApproval; pendingQuestion?: PendingQuestion;
  lastError?: { code: string; message: string; recovery: string; actionTaken?: string };
  lastSnapshot?: PageSnapshot; summary: string; facts: Record<string, string>;
  agentState?: AgentTaskState;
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

