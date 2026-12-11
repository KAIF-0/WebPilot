import { z } from 'zod';
import { DEFAULT_SETTINGS, LIMITS } from '../shared/constants/defaults';
import { clamp } from '../shared/utils';
import type { Settings } from '../shared/types';

const providerSchema = z.object({
  provider: z.literal('openai-compatible'),
  baseURL: z.string().trim(),
  apiKey: z.string(),
  model: z.string().trim(),
  temperature: z.number().min(LIMITS.temperature.min).max(LIMITS.temperature.max),
  maxOutputTokens: z.number().int().min(LIMITS.maxOutputTokens.min).max(LIMITS.maxOutputTokens.max),
  requestTimeoutMs: z.number().int().min(LIMITS.requestTimeoutMs.min).max(LIMITS.requestTimeoutMs.max),
});
const agentSchema = z.object({
  maxActionsPerTask: z.number().int(),
  maxPlanningTurns: z.number().int(),
  maxRetriesPerAction: z.number().int(),
  maxScrollActions: z.number().int(),
  maxWaitMs: z.number().int(),
  maxTaskDurationMs: z.number().int(),
  maxSnapshotChars: z.number().int(),
  maxNoProgressCycles: z.number().int(),
  askBeforeConsequentialActions: z.boolean(),
  approvalMode: z.enum(['strict', 'smart']),
  visualFallbackEnabled: z.boolean(),
});
const settingsSchema = z.object({
  provider: providerSchema,
  agent: agentSchema,
  appearance: z.object({ theme: z.enum(['system', 'light', 'dark']), density: z.enum(['comfortable', 'compact']), reducedMotion: z.boolean() }),
  setupComplete: z.boolean(),
});

const STORAGE_KEY = 'webpilot_settings_v1';

export function normalizeSettings(input: unknown): Settings {
  const parsed = settingsSchema.safeParse(input);
  const s = parsed.success ? parsed.data : DEFAULT_SETTINGS;
  return {
    ...s,
    provider: {
      ...s.provider,
      baseURL: s.provider.baseURL.trim(),
      model: s.provider.model.trim(),
      temperature: clamp(s.provider.temperature, LIMITS.temperature.min, LIMITS.temperature.max),
      maxOutputTokens: clamp(s.provider.maxOutputTokens, LIMITS.maxOutputTokens.min, LIMITS.maxOutputTokens.max),
      requestTimeoutMs: clamp(s.provider.requestTimeoutMs, LIMITS.requestTimeoutMs.min, LIMITS.requestTimeoutMs.max),
    },
    agent: {
      ...s.agent,
      maxActionsPerTask: clamp(s.agent.maxActionsPerTask, LIMITS.maxActionsPerTask.min, LIMITS.maxActionsPerTask.max),
      maxPlanningTurns: clamp(s.agent.maxPlanningTurns, LIMITS.maxPlanningTurns.min, LIMITS.maxPlanningTurns.max),
      maxRetriesPerAction: clamp(s.agent.maxRetriesPerAction, LIMITS.maxRetriesPerAction.min, LIMITS.maxRetriesPerAction.max),
      maxScrollActions: clamp(s.agent.maxScrollActions, LIMITS.maxScrollActions.min, LIMITS.maxScrollActions.max),
      maxWaitMs: clamp(s.agent.maxWaitMs, LIMITS.maxWaitMs.min, LIMITS.maxWaitMs.max),
      maxTaskDurationMs: clamp(s.agent.maxTaskDurationMs, LIMITS.maxTaskDurationMs.min, LIMITS.maxTaskDurationMs.max),
      maxSnapshotChars: clamp(s.agent.maxSnapshotChars, LIMITS.maxSnapshotChars.min, LIMITS.maxSnapshotChars.max),
      maxNoProgressCycles: clamp(s.agent.maxNoProgressCycles, LIMITS.maxNoProgressCycles.min, LIMITS.maxNoProgressCycles.max),
    },
    setupComplete: Boolean(s.setupComplete && s.provider.baseURL && s.provider.apiKey && s.provider.model),
  };
}

export async function getSettings(): Promise<Settings> {
  const raw = await chrome.storage.local.get(STORAGE_KEY);
  return normalizeSettings(raw[STORAGE_KEY]);
}

export async function saveSettings(next: Settings): Promise<Settings> {
  const normalized = normalizeSettings(next);
  await chrome.storage.local.set({ [STORAGE_KEY]: normalized });
  return normalized;
}

export async function clearSettings(): Promise<void> {
  await chrome.storage.local.remove(STORAGE_KEY);
}

export function maskApiKey(key: string): string {
  if (!key) return '';
  if (key.length <= 8) return '••••••••';
  return `${key.slice(0, 4)}••••••••${key.slice(-4)}`;
}
