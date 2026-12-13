import { uid, truncate } from '../shared/utils';
import { sessionManager } from '../background/session-manager';
import { broadcastSessionUpdate } from '../background/messaging';
import { push } from './chat';

type PendingResolver = { resolve: (v: any) => void; reject: (e: any) => void };
const questionWaiters = new Map<string, PendingResolver>();
const approvalWaiters = new Map<string, PendingResolver>();

export function cancelTask(tabId: number) {
  const s = sessionManager.get(tabId);
  sessionManager.abort(tabId);
  for (const [k, w] of questionWaiters) if (k.startsWith(tabId + ':')) { w.resolve('__cancelled__'); questionWaiters.delete(k); }
  for (const [k, w] of approvalWaiters) if (k.startsWith(tabId + ':')) { w.resolve(false); approvalWaiters.delete(k); }
  if (s?.currentTask) {
    sessionManager.updateTask(tabId, t => {
      t.status = 'cancelled'; t.pendingQuestion = undefined; t.pendingApproval = undefined;
      t.lastError = { code: 'USER_CANCELLED', message: 'Task cancelled by user.', recovery: 'You can start a new task in this tab.' };
      if (t.agentState) t.agentState.lastObservation = 'Cancelled by user';
    });
    push(tabId, 'assistant', 'Task cancelled. No further actions will run.', { kind: 'status' });
  } else {
    sessionManager.setStatus(tabId, 'idle');
  }
  broadcastSessionUpdate(tabId);
}

export function pauseTask(tabId: number) {
  sessionManager.updateTask(tabId, t => { if (['executing', 'planning', 'inspecting', 'verifying', 'waiting_for_user', 'paused'].includes(t.status)) t.status = 'paused'; });
  push(tabId, 'assistant', 'Pause requested. WebPilot will pause after the current step.', { kind: 'status' });
  broadcastSessionUpdate(tabId);
}

export function resumeTask(tabId: number) {
  const t = sessionManager.get(tabId)?.currentTask;
  if (t?.status === 'paused') { sessionManager.updateTask(tabId, tk => { tk.status = 'executing'; }); push(tabId, 'assistant', 'Resumed.', { kind: 'status' }); broadcastSessionUpdate(tabId); }
}

export function answerQuestion(tabId: number, questionId: string, answer: string) {
  const key = tabId + ':' + questionId;
  const w = questionWaiters.get(key);
  if (w) { w.resolve(answer); questionWaiters.delete(key); }
  sessionManager.updateTask(tabId, t => { if (t.pendingQuestion?.id === questionId) { t.facts[t.pendingQuestion.field || ('q_' + questionId)] = answer; t.pendingQuestion = undefined; t.status = 'executing'; } });
  broadcastSessionUpdate(tabId);
}

export function resolveApproval(tabId: number, approvalId: string, approved: boolean) {
  const key = tabId + ':' + approvalId;
  const w = approvalWaiters.get(key);
  if (w) { w.resolve(approved); approvalWaiters.delete(key); }
  sessionManager.updateTask(tabId, t => { if (t.pendingApproval?.id === approvalId) { t.pendingApproval = undefined; t.status = 'executing'; } });
  broadcastSessionUpdate(tabId);
}

export async function askUser(tabId: number, question: string, field?: string, reason?: string, expectedFormat?: string, signal?: AbortSignal): Promise<string> {
  const q = { id: uid('q'), question, field, reason, expectedFormat, createdAt: Date.now() };
  sessionManager.updateTask(tabId, t => { t.status = 'waiting_for_user'; t.pendingQuestion = q; if (t.agentState) t.agentState.pendingUserQuestions.push(q.id); });
  push(tabId, 'assistant', question + (expectedFormat ? ('\n\nExpected: ' + expectedFormat) : ''), { kind: 'question' });
  broadcastSessionUpdate(tabId);
  const answer = await new Promise<string>((resolve) => {
    questionWaiters.set(tabId + ':' + q.id, { resolve, reject: () => resolve('__cancelled__') });
    signal?.addEventListener('abort', () => resolve('__cancelled__'), { once: true });
  });
  return answer;
}

export async function requestApproval(tabId: number, actionName: string, argsSummary: string, target: string | undefined, reason: string, signal?: AbortSignal): Promise<boolean> {
  const a = { id: uid('appr'), actionName, argsSummary, target, reason, createdAt: Date.now() };
  sessionManager.updateTask(tabId, t => { t.status = 'waiting_for_user'; t.pendingApproval = a; if (t.agentState) t.agentState.pendingApprovalIds.push(a.id); });
  push(tabId, 'assistant', 'Approval needed: ' + actionName + (target ? (' (' + target + ')') : '') + '\n' + reason, { kind: 'approval' });
  broadcastSessionUpdate(tabId);
  return await new Promise<boolean>((resolve) => {
    approvalWaiters.set(tabId + ':' + a.id, { resolve, reject: () => resolve(false) });
    signal?.addEventListener('abort', () => resolve(false), { once: true });
  });
}

export async function waitWhilePaused(tabId: number, signal: AbortSignal) {
  while (!signal.aborted) {
    const t = sessionManager.get(tabId)?.currentTask;
    if (!t || t.status !== 'paused') return;
    await new Promise(r => setTimeout(r, 250));
  }
}

export function failTask(tabId: number, code: string, message: string, recovery: string, details?: string) {
  sessionManager.updateTask(tabId, t => {
    t.status = code === 'USER_CANCELLED' ? 'cancelled' : ((code === 'PAGE_NOT_SUPPORTED' || code === 'MODEL_UNSUPPORTED_FEATURE') ? 'unsupported' : 'failed');
    t.lastError = { code, message, recovery, actionTaken: details ? truncate(details, 200) : undefined };
    if (t.agentState) t.agentState.lastObservation = message;
  });
  push(tabId, 'assistant', message + '\n\nNext step: ' + recovery, { kind: 'error' });
  sessionManager.setAbort(tabId, undefined);
  broadcastSessionUpdate(tabId);
}
