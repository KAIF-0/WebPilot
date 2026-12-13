import type { AgentDecision } from '../shared/types';
import { truncate } from '../shared/utils';
import { sessionManager } from '../background/session-manager';
import { addDecision } from './state-store';

export function recordDecision(tabId: number, decision: AgentDecision['decision'], reason: string, observation: string, nextAction: string, extra?: Partial<AgentDecision>) {
  sessionManager.updateTask(tabId, t => {
    if (!t.agentState) return;
    addDecision(t.agentState, { decision, reason, observation: truncate(observation, 500), nextAction, ...extra });
  });
}

export function recordRecovery(tabId: number, issue: string, recovery: string, code?: string) {
  sessionManager.updateTask(tabId, t => {
    if (!t.agentState) return;
    t.agentState.recoveryHistory.push({ at: Date.now(), issue: truncate(issue, 300), recovery: truncate(recovery, 300), code });
    if (t.agentState.recoveryHistory.length > 40) t.agentState.recoveryHistory = t.agentState.recoveryHistory.slice(-40);
  });
}

export function markStepRunningForTool(tabId: number, toolName: string) {
  sessionManager.updateTask(tabId, tk => {
    const p = tk.agentState?.currentPlan; if (!p) return;
    const find = (pred: (s: string) => boolean) => p.steps.find(s => s.status === 'pending' && pred(s.description.toLowerCase()));
    let step = null as any;
    if (toolName === 'inspect_page') step = find(d => d.includes('inspect') || d.includes('read the current page') || d.includes('extract relevant'));
    else if (toolName === 'navigate_to') step = find(d => d.includes('navigate') || d.includes('open') || d.includes('relevant pages'));
    else if (toolName === 'go_back') step = find(d => d.includes('backtrack') || d.includes('navigate'));
    else if (toolName === 'save_finding') step = find(d => d.includes('save') || d.includes('finding') || d.includes('collect evidence'));
    else if (['click_element', 'fill_field', 'type_text', 'select_option', 'set_checkbox', 'press_key', 'scroll_page', 'scroll_to_element', 'wait_for_condition'].includes(toolName)) step = find(d => d.includes('act') || d.includes('interact') || d.includes('execute') || d.includes('complete the requested action'));
    if (step) step.status = 'running';
    tk.plan = p.steps.map(s => ({ id: s.id, description: s.description, status: s.status === 'completed' ? 'done' : s.status === 'running' ? 'active' : s.status === 'failed' ? 'failed' : 'pending' }));
  });
}

export function applyResultToPlan(tabId: number, name: string, result: any) {
  sessionManager.updateTask(tabId, tk => {
    if (!tk.agentState?.currentPlan) return;
    const p = tk.agentState.currentPlan;
    const mark = (pred: (d: string) => boolean, status: 'running' | 'completed' | 'failed') => {
      const step = p.steps.find(s => s.status !== 'completed' && pred(s.description.toLowerCase()));
      if (step) { step.status = status; if (status === 'completed') tk.agentState!.completedStepIds.push(step.id); if (status === 'failed') tk.agentState!.failedStepIds.push(step.id); }
    };
    if (!result?.success) {
      if (name === 'inspect_page') mark(d => d.includes('inspect') || d.includes('read the current page'), 'failed');
    } else {
      if (name === 'inspect_page') mark(d => d.includes('inspect') || d.includes('read the current page') || d.includes('extract relevant information'), 'completed');
      if (name === 'save_finding') mark(d => d.includes('save key findings') || d.includes('collect evidence'), 'completed');
      if (name === 'navigate_to' || name === 'go_back') mark(d => d.includes('navigate') || d.includes('backtrack'), 'completed');
      if (['click_element', 'fill_field', 'type_text', 'select_option', 'set_checkbox', 'press_key', 'scroll_page', 'scroll_to_element'].includes(name)) mark(d => d.includes('act step') || d.includes('interact') || d.includes('execute the requested action'), 'completed');
    }
    tk.plan = p.steps.map(s => ({ id: s.id, description: s.description, status: s.status === 'completed' ? 'done' : s.status === 'running' ? 'active' : s.status === 'failed' ? 'failed' : 'pending' }));
  });
}
