import type { AgentTaskState, AgentDecision, ActionRecord, Finding, TaskCheckpoint, StepVerification } from '../shared/types';

export function addDecision(state: AgentTaskState, d: Omit<AgentDecision,'at'> & { at?: number }) {
  state.decisions.push({ ...d, at: d.at ?? Date.now() });
  if (state.decisions.length > 80) state.decisions = state.decisions.slice(-80);
}
export function addActionRecord(state: AgentTaskState, rec: ActionRecord) {
  state.actionHistory = state.actionHistory || [];
  state.actionHistory.push(rec);
  if (state.actionHistory.length > 120) state.actionHistory = state.actionHistory.slice(-120);
}
export function addCheckpoint(state: AgentTaskState, cp: TaskCheckpoint) {
  state.checkpoints.push(cp);
  if (state.checkpoints.length > 30) state.checkpoints = state.checkpoints.slice(-30);
}
export function addFinding(state: AgentTaskState, finding: Finding) {
  state.findings.push(finding);
  if (state.findings.length > 60) state.findings = state.findings.slice(-60);
}
export function recordStepVerification(state: AgentTaskState, v: StepVerification) {
  state.stepVerifications = state.stepVerifications || [];
  state.stepVerifications.push(v);
  if (state.stepVerifications.length > 80) state.stepVerifications = state.stepVerifications.slice(-80);
}
export function markStepStatus(state: AgentTaskState, stepId: string, status: 'pending'|'running'|'completed'|'failed'|'skipped'|'blocked') {
  const step = state.currentPlan?.steps.find(s => s.id === stepId);
  if (!step) return;
  step.status = status;
  if (status === 'completed' && !state.completedStepIds.includes(stepId)) state.completedStepIds.push(stepId);
  if (status === 'failed' && !state.failedStepIds.includes(stepId)) state.failedStepIds.push(stepId);
}
