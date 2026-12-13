import type { IntentClassification, AgentTaskState, ExecutionPlan } from '../shared/types';
import { uid } from '../shared/utils';

export function makeTask(instruction: string) {
  return { taskId: uid('task'), instruction, status: 'planning' as const, plan: [], actionsUsed: 0, planningTurns: 0, retriesUsed: 0, noProgressCycles: 0, scrollActions: 0, startedAt: Date.now(), lastProgressAt: Date.now(), summary: '', facts: {} };
}

export function makeAgentState(taskId: string, sessionId: string, tabId: number, request: string, intent: IntentClassification, plan: ExecutionPlan, settings: any): AgentTaskState {
  return { taskId, sessionId, tabId, originalRequest: request, intent, objectives: intent?.objectives || [request], successCriteria: plan?.successCriteria || [], currentPlan: plan, planVersion: 1, completedStepIds: [], failedStepIds: [], failedStrategies: [], visitedPages: [], navigationHistory: [], findings: [], pendingUserQuestions: [], pendingApprovalIds: [], executionBudget: { maxActions: settings.agent.maxActionsPerTask, maxPlanningTurns: settings.agent.maxPlanningTurns, maxDurationMs: settings.agent.maxTaskDurationMs, actionsUsed: 0, planningTurnsUsed: 0 }, recoveryHistory: [], checkpoints: [], decisions: [] };
}
