import type { AgentSettings, AppearanceSettings, ProviderSettings, Settings } from '../types';

export const DEFAULT_PROVIDER: ProviderSettings = {
  provider: 'openai-compatible',
  baseURL: '',
  apiKey: '',
  model: '',
  temperature: 0.2,
  maxOutputTokens: 2000,
  requestTimeoutMs: 30000,
};

export const DEFAULT_AGENT: AgentSettings = {
  maxActionsPerTask: 40,
  maxPlanningTurns: 12,
  maxRetriesPerAction: 2,
  maxScrollActions: 12,
  maxWaitMs: 10000,
  maxTaskDurationMs: 5 * 60 * 1000,
  maxSnapshotChars: 12000,
  maxNoProgressCycles: 3,
  askBeforeConsequentialActions: true,
  approvalMode: 'strict',
  visualFallbackEnabled: false,
};

export const DEFAULT_APPEARANCE: AppearanceSettings = { theme: 'light', density: 'comfortable', reducedMotion: false };

export const DEFAULT_SETTINGS: Settings = {
  provider: DEFAULT_PROVIDER,
  agent: DEFAULT_AGENT,
  appearance: DEFAULT_APPEARANCE,
  setupComplete: false,
};

export const LIMITS = {
  maxActionsPerTask: { min: 5, max: 80 },
  maxPlanningTurns: { min: 3, max: 30 },
  maxRetriesPerAction: { min: 0, max: 4 },
  maxScrollActions: { min: 1, max: 40 },
  maxWaitMs: { min: 1000, max: 30000 },
  maxTaskDurationMs: { min: 60000, max: 15 * 60 * 1000 },
  maxSnapshotChars: { min: 2000, max: 30000 },
  maxNoProgressCycles: { min: 1, max: 8 },
  temperature: { min: 0, max: 2 },
  maxOutputTokens: { min: 256, max: 8000 },
  requestTimeoutMs: { min: 5000, max: 120000 },
} as const;
