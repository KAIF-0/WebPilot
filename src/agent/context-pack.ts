import type { AgentTaskState, PageSnapshot } from '../shared/types';
import { truncate } from '../shared/utils';
import { formatFindingsForPrompt } from './finding-utils';

export function buildContextPack(state: AgentTaskState | undefined, snapshot?: PageSnapshot): string {
  if (!state) return '';
  const plan = state.currentPlan;
  const steps = (plan?.steps || []).slice(0, 12).map((s, i) => {
    const mark = s.status === 'completed' ? '[x]' : s.status === 'running' ? '[>]' : s.status === 'failed' ? '[!]' : '[ ]';
    return mark + ' ' + (i + 1) + '. ' + s.description;
  }).join('\n');
  const failed = (state.failedStrategies || []).slice(-5).map(x => '- ' + truncate(x, 140)).join('\n');
  const recentActions = (state.actionHistory || []).slice(-6).map(a => '- ' + a.tool + ': ' + (a.success ? 'ok' : 'fail') + (a.evidence ? ' (' + truncate(a.evidence, 100) + ')' : '')).join('\n');
  const findings = state.findings?.length ? formatFindingsForPrompt(state.findings.slice(-8)) : 'None';
  return [
    'GOAL: ' + truncate(state.originalRequest, 500),
    'INTENT: ' + (state.intent?.type || 'unknown'),
    'SUCCESS CRITERIA: ' + (state.successCriteria || []).slice(0, 6).join(' | '),
    'CURRENT PLAN (v' + state.planVersion + '):\n' + (steps || 'none'),
    'LAST OBSERVATION: ' + truncate(state.lastObservation || '', 500),
    'RECENT ACTIONS:\n' + (recentActions || '- none'),
    'FAILED STRATEGIES:\n' + (failed || '- none'),
    'FINDINGS:\n' + truncate(findings, 1800),
    snapshot ? ('CURRENT PAGE: ' + snapshot.title + ' | ' + snapshot.url) : '',
    'BUDGET: actions ' + state.executionBudget.actionsUsed + '/' + state.executionBudget.maxActions + ', planning ' + state.executionBudget.planningTurnsUsed + '/' + state.executionBudget.maxPlanningTurns,
  ].filter(Boolean).join('\n\n');
}
