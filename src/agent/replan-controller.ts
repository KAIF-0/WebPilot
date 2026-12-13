import type { ExecutionPlan } from '../shared/types';
import { uid } from '../shared/utils';
import { sessionManager } from '../background/session-manager';
import { getSettings } from '../storage/settings-store';
import { replanWithModel } from './replanner';
import { buildPlan } from './planner';
import { recordDecision } from './task-records';
import { push } from './chat';

export async function maybeReplan(tabId: number, reason: string, signal?: AbortSignal) {
  const s = sessionManager.get(tabId);
  const t = s?.currentTask; const st = t?.agentState;
  if (!t || !st || !st.currentPlan || !st.intent) return false;
  if ((st.planVersion || 1) >= 5) return false;
  const recentFails = st.recoveryHistory.slice(-4);
  const lastIssue = recentFails[recentFails.length - 1]?.issue; const sameIssue = recentFails.length >= 2 && !!lastIssue && recentFails.slice(-2).every(r => r.issue === lastIssue);
  const should = t.noProgressCycles >= 2 || sameIssue;
  if (!should) return false;
  const oldPlan = st.currentPlan;
  const completed = oldPlan.steps.filter(x => x.status === 'completed');
  const remaining = oldPlan.steps.filter(x => x.status !== 'completed');
  if (remaining.length === 0) return false;
  let nextPlan: ExecutionPlan | null = null;
  try {
    const settings = await getSettings();
    nextPlan = await replanWithModel({ provider: settings.provider, state: st, reason, signal });
  } catch {}
  if (!nextPlan) nextPlan = buildPlan(st.intent, t.taskId);
  const newVersion = (st.planVersion || 1) + 1;
  // Preserve completed steps; append/replace remaining with replanned steps.
  const keepIds = new Set(completed.map(c => c.id));
  const nextSteps = (nextPlan.steps || []).filter(s => !keepIds.has(s.id)).map((s2, i) => ({ ...s2, id: uid('step'), status: (i === 0 ? 'running' : 'pending') as any }));
  const merged = { ...nextPlan, taskId: t.taskId, intent: st.intent, goal: oldPlan.goal || st.originalRequest, successCriteria: oldPlan.successCriteria?.length ? oldPlan.successCriteria : nextPlan.successCriteria, steps: [...completed, ...nextSteps].slice(0, 14) };
  sessionManager.updateTask(tabId, tk => {
    if (!tk.agentState) return;
    tk.agentState.currentPlan = merged as any;
    tk.agentState.planVersion = newVersion;
    tk.plan = merged.steps.map(s => ({ id: s.id, description: s.description, status: s.status === 'completed' ? 'done' : s.status === 'running' ? 'active' : s.status === 'failed' ? 'failed' : 'pending' }));
    tk.noProgressCycles = 0;
  });
  recordDecision(tabId, 'REPLAN', reason, 'adaptive replanning', 'Follow replanned remaining steps.', { expectedOutcome: 'A different viable path' });
  push(tabId, 'assistant', 'Replanning: ' + reason, { kind: 'status' });
  return true;
}
