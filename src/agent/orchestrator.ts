import type { PageSnapshot, ChatMessage, IntentClassification, AgentTaskState, ExecutionPlan, Finding, AgentDecision } from '../shared/types';
import { uid, isRestrictedUrl, truncate } from '../shared/utils';
import { getSettings } from '../storage/settings-store';
import { sessionManager } from '../background/session-manager';
import { ensureContentScript, sendToTab, broadcastSessionUpdate } from '../background/messaging';
import { completeWithTools, completeText } from '../ai/openai-client';
import { toErrorMessage } from '../shared/errors';
import { classifyIntent } from './intent';
import { buildPlan, buildPlanWithModel, validatePlanCapabilities } from './planner';
import { normalizeKey, verifyFindings, formatFindingsForPrompt } from './finding-utils';
import { getRelevantSkills } from './skills/registry';
import { assertToolAllowed } from './tool-policy';
import { capabilitiesForPlanner, getToolDefinitionsForIntent } from './capabilities';
import { buildContextPack } from './context-pack';
import { buildSystemPrompt, compactSnapshotForModel } from './prompt';
import { addDecision, addActionRecord, addCheckpoint, addFinding } from './state-store';
import { replanWithModel } from './replanner';
import { shouldForceInspectAfterNav, isResearchEvidenceSufficient, buildRecoveryHint, isPastingFullInstructionIntoSearch } from './decision-engine';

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
  sessionManager.updateTask(tabId, t => { if (['executing','planning','inspecting','verifying','waiting_for_user','paused'].includes(t.status)) t.status = 'paused'; });
  push(tabId, 'assistant', 'Pause requested. WebPilot will pause after the current step.', { kind: 'status' });
  broadcastSessionUpdate(tabId);
}
export function resumeTask(tabId: number) {
  const t = sessionManager.get(tabId)?.currentTask;
  if (t?.status === 'paused') { sessionManager.updateTask(tabId, tk => { tk.status = 'executing'; }); push(tabId,'assistant','Resumed.',{kind:'status'}); broadcastSessionUpdate(tabId); }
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

function push(tabId: number, role: 'user'|'assistant', content: string, meta?: ChatMessage['meta']) {
  sessionManager.pushMessage(tabId, { id: uid('m'), role, content, createdAt: Date.now(), meta });
  broadcastSessionUpdate(tabId);
}

// Tool definitions are derived from capability registry (single source).

function toolDefsForIntent(intent: IntentClassification) {
  return getToolDefinitionsForIntent(intent.type).filter(t => isAllowedForIntent(t.name, intent));
}
function isAllowedForIntent(name: string, intent: IntentClassification) {
  const readOnly = ['get_page_info','inspect_page','find_element','read_element','extract_links','scroll_page','scroll_to_element','wait_for_condition','request_user_input','done'];
  if (intent.type === 'general') return false; // handled separately (no tools)
  if (intent.type === 'page_read') return readOnly.includes(name);
  if (name === 'save_finding') return intent.type === 'research' || intent.type === 'hybrid';
  try { assertToolAllowed('agent', name); return true; } catch { return false; }
}

function makeTask(instruction: string) {
  return { taskId: uid('task'), instruction, status: 'planning' as const, plan: [], actionsUsed: 0, planningTurns: 0, retriesUsed: 0, noProgressCycles: 0, scrollActions: 0, startedAt: Date.now(), lastProgressAt: Date.now(), summary: '', facts: {} };
}
function makeAgentState(taskId: string, sessionId: string, tabId: number, request: string, intent: IntentClassification, plan: ExecutionPlan, settings: any): AgentTaskState {
  return { taskId, sessionId, tabId, originalRequest: request, intent, objectives: intent?.objectives || [request], successCriteria: plan?.successCriteria || [], currentPlan: plan, planVersion: 1, completedStepIds: [], failedStepIds: [], failedStrategies: [], visitedPages: [], navigationHistory: [], findings: [], pendingUserQuestions: [], pendingApprovalIds: [], executionBudget: { maxActions: settings.agent.maxActionsPerTask, maxPlanningTurns: settings.agent.maxPlanningTurns, maxDurationMs: settings.agent.maxTaskDurationMs, actionsUsed: 0, planningTurnsUsed: 0 }, recoveryHistory: [], checkpoints: [], decisions: [] };
}
function recordDecision(tabId: number, decision: AgentDecision['decision'], reason: string, observation: string, nextAction: string, extra?: Partial<AgentDecision>) {
  sessionManager.updateTask(tabId, t => {
    if (!t.agentState) return;
    addDecision(t.agentState, { decision, reason, observation: truncate(observation, 500), nextAction, ...extra });
  });
}
function recordRecovery(tabId: number, issue: string, recovery: string, code?: string) {
  sessionManager.updateTask(tabId, t => {
    if (!t.agentState) return;
    t.agentState.recoveryHistory.push({ at: Date.now(), issue: truncate(issue, 300), recovery: truncate(recovery, 300), code });
    if (t.agentState.recoveryHistory.length > 40) t.agentState.recoveryHistory = t.agentState.recoveryHistory.slice(-40);
  });
}
function markStepRunningForTool(tabId: number, toolName: string) {
  sessionManager.updateTask(tabId, tk => {
    const p = tk.agentState?.currentPlan; if (!p) return;
    const find = (pred: (s:string)=>boolean) => p.steps.find(s => s.status === 'pending' && pred(s.description.toLowerCase()));
    let step = null as any;
    if (toolName === 'inspect_page') step = find(d => d.includes('inspect') || d.includes('read the current page') || d.includes('extract relevant'));
    else if (toolName === 'navigate_to') step = find(d => d.includes('navigate') || d.includes('open') || d.includes('relevant pages'));
    else if (toolName === 'go_back') step = find(d => d.includes('backtrack') || d.includes('navigate'));
    else if (toolName === 'save_finding') step = find(d => d.includes('save') || d.includes('finding') || d.includes('collect evidence'));
    else if (['click_element','fill_field','type_text','select_option','set_checkbox','press_key','scroll_page','scroll_to_element','wait_for_condition'].includes(toolName)) step = find(d => d.includes('act') || d.includes('interact') || d.includes('execute') || d.includes('complete the requested action'));
    if (step) step.status = 'running';
    tk.plan = p.steps.map(s => ({ id: s.id, description: s.description, status: s.status === 'completed' ? 'done' : s.status === 'running' ? 'active' : s.status === 'failed' ? 'failed' : 'pending' }));
  });
}
async function maybeReplan(tabId: number, reason: string, signal?: AbortSignal) {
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
  const nextSteps = (nextPlan.steps || []).filter(s => !keepIds.has(s.id)).map((s2, i) => ({ ...s2, id: uid('step'), status: (i===0 ? 'running' : 'pending') as any }));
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
function isConsequential(name: string, args: any): { yes: boolean; reason: string } {
  if (name === 'navigate_to') return { yes: true, reason: 'Navigation can change page state or leave the current workflow.' };
  if (name === 'click_element') {
    const reason = String(args?.reason || '').toLowerCase();
    if (/(submit|send|pay|purchase|buy|delete|remove|publish|post|confirm|agree|accept|sign|apply|checkout|place order)/.test(reason)) {
      return { yes: true, reason: 'This click may trigger a consequential action.' };
    }
  }
  return { yes: false, reason: '' };
}
async function askUser(tabId: number, question: string, field?: string, reason?: string, expectedFormat?: string, signal?: AbortSignal): Promise<string> {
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
async function requestApproval(tabId: number, actionName: string, argsSummary: string, target: string | undefined, reason: string, signal?: AbortSignal): Promise<boolean> {
  const a = { id: uid('appr'), actionName, argsSummary, target, reason, createdAt: Date.now() };
  sessionManager.updateTask(tabId, t => { t.status = 'waiting_for_user'; t.pendingApproval = a; if (t.agentState) t.agentState.pendingApprovalIds.push(a.id); });
  push(tabId, 'assistant', 'Approval needed: ' + actionName + (target ? (' (' + target + ')') : '') + '\n' + reason, { kind: 'approval' });
  broadcastSessionUpdate(tabId);
  return await new Promise<boolean>((resolve) => {
    approvalWaiters.set(tabId + ':' + a.id, { resolve, reject: () => resolve(false) });
    signal?.addEventListener('abort', () => resolve(false), { once: true });
  });
}

function missingArg(name: string, arg: string) {
  return { success: false, error: { code: 'INVALID_ACTION_ARGS', message: 'Missing required argument "' + arg + '" for ' + name + '.', recovery: 'Call the tool with required args. For element tools, use a real ref from the latest inspect_page/find_element result.' } };
}
async function execTool(tabId: number, name: string, args: any, intent: IntentClassification): Promise<any> {
  if (!isAllowedForIntent(name, intent)) {
    return { success: false, error: { code: 'PERMISSION_DENIED', message: 'Tool ' + name + ' is not allowed for ' + intent.type + ' intent.', recovery: 'Use an allowed tool for this intent.' } };
  }
  // Hard mode blocks (defense in depth)
  if (intent.type === 'page_read' && ['click_element','fill_field','type_text','select_option','set_checkbox','select_radio','hover_element','press_key','navigate_to','go_back'].includes(name)) {
    return { success: false, error: { code: 'PERMISSION_DENIED', message: 'Tool ' + name + ' is blocked in page_read mode.', recovery: 'Use read-only tools only.' } };
  }
  // Arg validation to prevent undefined-ref loops
  const badRef = (v:any) => !v || v === 'undefined' || v === 'null';
  if (['click_element','read_element','scroll_to_element','select_radio','hover_element'].includes(name) && badRef(args?.ref)) return missingArg(name, 'ref');
  if (name === 'fill_field') { if (badRef(args?.ref)) return missingArg(name, 'ref'); if (args?.value === undefined) return missingArg(name, 'value'); }
  if (name === 'type_text') { if (badRef(args?.ref)) return missingArg(name, 'ref'); if (args?.text === undefined) return missingArg(name, 'text'); }
  if (name === 'select_option') { if (badRef(args?.ref)) return missingArg(name, 'ref'); if (args?.value === undefined) return missingArg(name, 'value'); }
  if (name === 'set_checkbox') { if (badRef(args?.ref)) return missingArg(name, 'ref'); if (typeof args?.checked !== 'boolean') return missingArg(name, 'checked'); }
  if (name === 'press_key' && !args?.key) return missingArg(name, 'key');
  if (name === 'navigate_to' && !args?.url) return missingArg(name, 'url');
  if (name === 'find_element' && !args?.description) return missingArg(name, 'description');
  if (name === 'wait_for_condition' && !args?.condition) return missingArg(name, 'condition');
  switch (name) {
    case 'get_page_info': return await sendToTab(tabId, { type: 'GET_PAGE_INFO' });
    case 'inspect_page': {
      const settings = await getSettings();
      const r: any = await sendToTab(tabId, { type: 'INSPECT_PAGE', maxChars: settings.agent.maxSnapshotChars });
      if (r?.success && r.data) {
        const snap = r.data as PageSnapshot;
        sessionManager.updateTask(tabId, t => {
          t.lastSnapshot = snap; t.lastProgressAt = Date.now();
          if (t.agentState) {
            t.agentState.visitedPages.push({ url: snap.url, title: snap.title, at: Date.now() });
            if (t.agentState.visitedPages.length > 30) t.agentState.visitedPages = t.agentState.visitedPages.slice(-30);
            t.agentState.lastObservation = 'Inspected ' + snap.url;
            t.agentState.checkpoints.push({ id: uid('cp'), at: Date.now(), url: snap.url, note: 'snapshot', snapshotHash: snap.hash });
            if (t.agentState.checkpoints.length > 20) t.agentState.checkpoints = t.agentState.checkpoints.slice(-20);
          }
        });
      }
      return r;
    }
    case 'save_finding': {
      const key = String(args.key || args.objectiveId || 'finding');
      const value = args.value ?? '';
      const evidenceText = truncate(String(args.evidenceText || ''), 1500);
      const source = {
        url: String(args.sourceUrl || sessionManager.get(tabId)?.url || ''),
        pageTitle: String(args.sourceTitle || sessionManager.get(tabId)?.title || ''),
        evidenceText,
        observedAt: Date.now(),
      };
      const finding: Finding = {
        id: uid('f'),
        objectiveId: String(args.objectiveId || key),
        key,
        value,
        status: (args.status || 'unverified') as Finding['status'],
        source,
        confidence: typeof args.confidence === 'number' ? Math.max(0, Math.min(1, args.confidence)) : 0.5,
        verificationNotes: args.verificationNotes ? [String(args.verificationNotes)] : [],
      };
      sessionManager.updateTask(tabId, t => {
        if (!t.agentState) return;
        const normKey = normalizeKey(String(key || args.objectiveId || ''));
        if (normKey) {
          const prev = t.agentState.findings.filter(f => normalizeKey(String((f as any).key || f.objectiveId || '')) === normKey);
          if (prev.length) {
            const same = prev.some(p => String(p.value).toLowerCase().trim() === String(value).toLowerCase().trim());
            finding.status = same ? (finding.status === 'unverified' ? 'verified' : finding.status) : 'contradictory';
            finding.verificationNotes = Array.from(new Set([...(finding.verificationNotes||[]), same ? 'Corroborates prior finding for same key.' : 'Contradicts prior finding for same key.']));
            if (!same) for (const p of prev) { p.status = 'contradictory'; p.verificationNotes = Array.from(new Set([...(p.verificationNotes||[]), 'Contradicted by later finding.'])); }
          }
        }
        t.agentState.findings.push(finding);
        if (t.agentState.findings.length > 40) t.agentState.findings = t.agentState.findings.slice(-40);
        t.agentState.lastObservation = 'Saved finding (' + finding.status + ') from ' + source.url;
        t.lastProgressAt = Date.now();
      });
      return { success: true, data: { findingId: finding.id, status: finding.status, key }, verification: { status: 'verified', evidence: 'Finding saved: ' + finding.status }, changed: true };
    }
    case 'find_element': return await sendToTab(tabId, { type: 'FIND_ELEMENT', description: String(args.description || '') });
    case 'click_element': return await sendToTab(tabId, { type: 'CLICK_ELEMENT', ref: String(args.ref) });
    case 'fill_field': return await sendToTab(tabId, { type: 'FILL_FIELD', ref: String(args.ref), value: String(args.value ?? '') });
    case 'type_text': return await sendToTab(tabId, { type: 'TYPE_TEXT', ref: String(args.ref), text: String(args.text ?? ''), append: Boolean(args.append) });
    case 'select_option': return await sendToTab(tabId, { type: 'SELECT_OPTION', ref: String(args.ref), value: String(args.value ?? '') });
    case 'set_checkbox': return await sendToTab(tabId, { type: 'SET_CHECKBOX', ref: String(args.ref), checked: Boolean(args.checked) });
    case 'select_radio': return await sendToTab(tabId, { type: 'SELECT_RADIO', ref: String(args.ref) });
    case 'hover_element': return await sendToTab(tabId, { type: 'HOVER_ELEMENT', ref: String(args.ref) });
    case 'scroll_page': return await sendToTab(tabId, { type: 'SCROLL_PAGE', direction: args.direction || 'down', amount: args.amount });
    case 'scroll_to_element': return await sendToTab(tabId, { type: 'SCROLL_TO_ELEMENT', ref: String(args.ref) });
    case 'press_key': return await sendToTab(tabId, { type: 'PRESS_KEY', key: String(args.key), ref: args.ref });
    case 'extract_links': return await sendToTab(tabId, { type: 'EXTRACT_LINKS', limit: args.limit || 30 });
    case 'read_element': return await sendToTab(tabId, { type: 'READ_ELEMENT', ref: String(args.ref) });
    case 'wait_for_condition': return await sendToTab(tabId, { type: 'WAIT_FOR_CONDITION', condition: args.condition, value: args.value, timeoutMs: args.timeoutMs || 5000 });
    case 'navigate_to': {
      const url = String(args.url || '');
      const r: any = await sendToTab(tabId, { type: 'NAVIGATE_TO', url });
      sessionManager.updateTask(tabId, t => {
        if (t.agentState) {
          t.agentState.navigationHistory.push({ url, at: Date.now(), reason: 'navigate_to' });
          if (t.agentState.navigationHistory.length > 50) t.agentState.navigationHistory = t.agentState.navigationHistory.slice(-50);
          t.agentState.lastObservation = 'Navigated to ' + url;
        }
      });
      return r;
    }
    case 'go_back': {
      const r: any = await sendToTab(tabId, { type: 'GO_BACK' });
      sessionManager.updateTask(tabId, t => {
        if (t.agentState) {
          t.agentState.navigationHistory.push({ url: sessionManager.get(tabId)?.url || '', at: Date.now(), reason: 'go_back' });
          t.agentState.lastObservation = 'Went back to previous page';
        }
      });
      return r;
    }
    default: return { success: false, error: { code: 'UNKNOWN_ERROR', message: 'Unknown tool ' + name, recovery: 'Use a supported tool.' } };
  }
}

function mapStatusCode(e: any): string {
  const status = e?.status || e?.response?.status;
  if (status === 401 || status === 403) return 'MODEL_AUTH_ERROR';
  if (status === 404) return 'MODEL_UNSUPPORTED_FEATURE';
  if (status === 429) return 'MODEL_RATE_LIMIT';
  if (status >= 500) return 'MODEL_UNAVAILABLE';
  if (/context|token/i.test(String(e?.message)) && /limit|exceed|length/i.test(String(e?.message))) return 'MODEL_CONTEXT_LIMIT';
  return 'MODEL_UNAVAILABLE';
}
function friendlyProviderError(e: any): string {
  const status = e?.status || e?.response?.status;
  const msg = toErrorMessage(e).replace(/sk-[a-zA-Z0-9]+/g, 'sk-.');
  if (status === 401 || status === 403) return 'Model provider authentication failed (' + status + ').';
  if (status === 404) return 'Model or endpoint not found (404). Check Base URL and exact model name.';
  if (status === 429) return 'Model provider rate limit/quota error (429).';
  if (status >= 500) return 'Model provider server error (' + status + ').';
  if (/CORS|Failed to fetch|NetworkError/i.test(msg)) return 'Network/CORS error while calling the model provider.';
  return 'Model request failed: ' + truncate(msg, 240);
}
function providerRecovery(e: any): string {
  const status = e?.status || e?.response?.status;
  if (status === 401 || status === 403) return 'Open Settings, verify API key/Base URL, then Test connection.';
  if (status === 404) return 'Open Settings and verify the exact model name and Base URL.';
  if (status === 429) return 'Wait and retry, or use another model/provider key.';
  if (/CORS|Failed to fetch|NetworkError/i.test(String(e?.message))) return 'Check provider CORS/browser access and Base URL. If needed, use a compatible local gateway endpoint.';
  return 'Check Settings, run Test connection, then retry.';
}
function failTask(tabId: number, code: string, message: string, recovery: string, details?: string) {
  sessionManager.updateTask(tabId, t => {
    t.status = code === 'USER_CANCELLED' ? 'cancelled' : ((code === 'PAGE_NOT_SUPPORTED' || code === 'MODEL_UNSUPPORTED_FEATURE') ? 'unsupported' : 'failed');
    t.lastError = { code, message, recovery, actionTaken: details ? truncate(details, 200) : undefined };
    if (t.agentState) t.agentState.lastObservation = message;
  });
  push(tabId, 'assistant', message + '\n\nNext step: ' + recovery, { kind: 'error' });
  sessionManager.setAbort(tabId, undefined);
  broadcastSessionUpdate(tabId);
}
async function waitWhilePaused(tabId: number, signal: AbortSignal) {
  while (!signal.aborted) {
    const t = sessionManager.get(tabId)?.currentTask;
    if (!t || t.status !== 'paused') return;
    await new Promise(r => setTimeout(r, 250));
  }
}

export async function synthesizeResearchAnswer(settings: any, instruction: string, findings: Finding[], pageContext: string): Promise<string> {
  const verifiedFindings = verifyFindings(findings.map(f => ({ ...f, source: { ...f.source }, verificationNotes: [...(f.verificationNotes || [])] })));
  const prompt = [
    'You are WebPilot. Synthesize a direct answer to the user request using ONLY the findings and page context provided.',
    'Do not invent facts, prices, or features. Prefer corroborated/official/primary sources when present.',
    'If evidence is missing, conflicting, or unverified, say so clearly and do not guess.',
    'Return a clear structured answer with: short direct answer, key points/comparison, sources (URLs), unknowns/limitations.',
    'When findings conflict, explicitly call out the conflict.'
  ].join(' ');
  const res = await completeText({
    provider: settings.provider,
    messages: [
      { role: 'system', content: prompt },
      { role: 'user', content: 'User request:\n' + instruction + '\n\nFindings (with verification status):\n' + formatFindingsForPrompt(verifiedFindings) + '\n\nLatest page context:\n' + truncate(pageContext, 6000) }
    ],
    maxTokens: Math.max(700, settings.provider.maxOutputTokens),
  });
  return (res.text || '').trim();
}

export async function runTask(tabId: number, instruction: string) {
  const settings = await getSettings();
  if (!settings.setupComplete || !settings.provider.baseURL || !settings.provider.apiKey || !settings.provider.model) {
    push(tabId, 'assistant', 'Setup required: open Settings and enter Base URL, API key, and the exact model name, then run Test connection.', { kind: 'error' });
    sessionManager.setStatus(tabId, 'idle');
    broadcastSessionUpdate(tabId);
    return;
  }

  const tab = await chrome.tabs.get(tabId).catch(() => undefined);
  if (!tab) { push(tabId,'assistant','Tab not available. Open WebPilot on an active tab.',{kind:'error'}); return; }

  sessionManager.abort(tabId);
  const controller = new AbortController();
  sessionManager.setAbort(tabId, controller);
  const session = sessionManager.getOrCreate(tabId, tab.windowId ?? 0, tab.url ?? '', tab.title ?? '');
  const previousTask = session.currentTask ? { ...session.currentTask, agentState: session.currentTask.agentState ? { ...session.currentTask.agentState } : undefined } : undefined;
  const recentConversation = (session.conversation || []).slice(-8).map(m => ({ role: m.role, content: m.content }));
  const task = makeTask(instruction);
  sessionManager.setTask(tabId, task);
  push(tabId, 'user', instruction);
  broadcastSessionUpdate(tabId);

  // 1) Intent classification
  sessionManager.updateTask(tabId, t => { t.status = 'planning'; });
  push(tabId, 'assistant', 'Understanding your request...', { kind: 'status' });
  broadcastSessionUpdate(tabId);
  let intent: IntentClassification;
  try {
    const intentContext = [
      previousTask?.instruction ? ('Previous task: ' + truncate(previousTask.instruction, 400)) : '',
      previousTask?.summary ? ('Previous result: ' + truncate(previousTask.summary, 800)) : '',
      recentConversation.filter(m => m.role === 'user' || m.role === 'assistant').slice(-4).map(m => m.role + ': ' + truncate(m.content, 300)).join('\n')
    ].filter(Boolean).join('\n');
    intent = await classifyIntent(instruction, settings.provider, intentContext);
  } catch {
    intent = { type: 'clarification_required', originalRequest: instruction, objectives: [instruction], requiresBrowser: false, requiresPageInteraction: false, requiresExternalResearch: false, requiresUserInput: true, explanation: 'Could not classify request safely.', confidence: 0.2 };
  }

  // 2) Plan (model-assisted, fallback deterministic)
  const plan = await buildPlanWithModel({ provider: settings.provider, intent, taskId: task.taskId, signal: controller.signal });
  const capCheck = validatePlanCapabilities(plan);
  if (!capCheck.ok) {
    failTask(tabId, 'UNSUPPORTED_CAPABILITY', 'This task requires capabilities that are not available: ' + capCheck.missing.join(', '), 'Try a simpler request or use a supported workflow.');
    return;
  }

  sessionManager.updateTask(tabId, t => {
    t.agentState = makeAgentState(t.taskId, session.sessionId, tabId, instruction, intent, plan, settings);
    t.plan = plan.steps.map(s => ({ id: s.id, description: s.description, status: s.status === 'completed' ? 'done' : s.status === 'running' ? 'active' : s.status === 'failed' ? 'failed' : 'pending' }));
  });
  recordDecision(tabId, 'CONTINUE', 'Intent classified and plan created.', 'intent=' + intent.type, 'Execute plan.');
  push(tabId, 'assistant', 'Intent: ' + intent.type + ' (confidence ' + intent.confidence.toFixed(2) + ').\nPlan: ' + plan.steps.map((s,i)=> (i+1)+'. '+s.description).join(' | '), { kind: 'status' });
  broadcastSessionUpdate(tabId);

  // 3) Route by intent
  if (intent.type === 'general') {
    try {
      const res = await completeText({
        provider: settings.provider,
        messages: [
          { role: 'system', content: 'You are WebPilot. Answer the user clearly and factually. No browser actions are available/needed.' },
          ...session.conversation.filter(m => (m.role === 'user' || m.role === 'assistant') && m.content !== instruction).slice(-8).map(m => ({ role: m.role as 'user'|'assistant', content: truncate(m.content, 1500) })),
          { role: 'user', content: instruction },
        ],
        maxTokens: Math.max(512, settings.provider.maxOutputTokens),
        signal: controller.signal,
      });
      const text = (res.text || '').trim() || 'No response.';
      sessionManager.updateTask(tabId, t => { t.status = 'completed'; t.summary = text; if (t.agentState) t.agentState.lastObservation = 'Answered directly (no browser).'; });
      push(tabId, 'assistant', text);
      sessionManager.setAbort(tabId, undefined);
      broadcastSessionUpdate(tabId);
      return;
    } catch (e: any) {
      if (controller.signal.aborted) return;
      failTask(tabId, mapStatusCode(e), friendlyProviderError(e), providerRecovery(e), toErrorMessage(e));
      return;
    }
  }

  if (intent.type === 'clarification_required') {
    const q = intent.explanation || 'I need a bit more detail to proceed safely.';
    const answer = await askUser(tabId, q + '\n\nWhat exactly do you want me to do?', 'clarification', 'Intent is ambiguous.', 'A specific instruction', controller.signal);
    if (answer === '__cancelled__' || controller.signal.aborted) return;
    // Re-run with clarified instruction.
    sessionManager.setAbort(tabId, undefined);
    await runTask(tabId, instruction + '\n\nUser clarification: ' + answer);
    return;
  }

  if (intent.type === 'unsupported') {
    sessionManager.updateTask(tabId, t => { t.status = 'unsupported'; t.summary = intent.explanation; });
    push(tabId, 'assistant', 'I can\'t do that safely or with available capabilities.\n\n' + intent.explanation, { kind: 'error' });
    sessionManager.setAbort(tabId, undefined);
    broadcastSessionUpdate(tabId);
    return;
  }

  // Browser-required intents from here
  if (isRestrictedUrl(tab.url)) {
    failTask(tabId, 'PAGE_NOT_SUPPORTED', 'This page is restricted by the browser (chrome://, web store, or internal pages). Open a normal website tab and try again.', 'Open a normal website tab, then retry.');
    return;
  }

  try { await ensureContentScript(tabId); } catch (e) {
    failTask(tabId, 'CONTENT_SCRIPT_UNAVAILABLE', 'Could not connect to the page content script.', 'Reload the page and try again. On restricted pages WebPilot cannot run.', String(e));
    return;
  }

  const toolDefs = toolDefsForIntent(intent);
  type Msg = { role: 'system'|'user'|'assistant'|'tool'; content: string; tool_call_id?: string; tool_calls?: any[]; name?: string };
  const messages: Msg[] = [
    { role: 'system', content: buildSystemPrompt(intent, plan) },
  ];
  const recent = recentConversation.filter(m => (m.role === 'user' || m.role === 'assistant') && m.content !== instruction).slice(-10);
  const prior = recent.slice(0, -2).map(m => ({ role: m.role as 'user'|'assistant', content: truncate(m.content, 900) }));
  for (const m of prior) messages.push(m);

  const lastUser = [...recent].reverse().find(m => m.role === 'user')?.content || '';
  const lastAssistant = [...recent].reverse().find(m => m.role === 'assistant')?.content || '';
  const prevTask = previousTask && previousTask.instruction !== instruction ? previousTask : undefined;
  const contextBlock = [
    prevTask ? ('Previous task instruction: ' + truncate(prevTask.instruction, 500)) : '',
    prevTask?.summary ? ('Previous task result/summary: ' + truncate(prevTask.summary, 1400)) : '',
    prevTask?.agentState?.lastObservation ? ('Previous task last observation: ' + truncate(prevTask.agentState.lastObservation, 500)) : '',
    prevTask?.lastSnapshot?.url ? ('Previous page URL: ' + prevTask.lastSnapshot.url) : '',
    prevTask?.lastSnapshot?.title ? ('Previous page title: ' + prevTask.lastSnapshot.title) : '',
    prevTask?.agentState?.findings?.length ? ('Previous findings: ' + truncate(formatFindingsForPrompt(prevTask.agentState.findings), 1200)) : '',
    lastUser ? ('Most recent prior user message: ' + truncate(lastUser, 500)) : '',
    lastAssistant ? ('Most recent prior assistant message: ' + truncate(lastAssistant, 1400)) : '',
  ].filter(Boolean).join('\n');

  messages.push({
    role: 'user',
    content:
      (contextBlock ? ('Recent session context (use this to resolve references like "it/that/open this"):\n' + contextBlock + '\n\n') : '') +
      'Current user request:\n' + instruction +
      '\n\nIntent (validated): ' + JSON.stringify({ type: intent.type, objectives: intent.objectives, requiresBrowser: intent.requiresBrowser, requiresExternalResearch: intent.requiresExternalResearch, requiresPageInteraction: intent.requiresPageInteraction }) +
      '\n\nExecution plan:\n' + plan.steps.map((s, i) => (i+1) + '. ' + s.description + ' [tools: ' + (s.requiredTools.join(',') || 'none') + ']').join('\n')
  });

  // Initial page context (read-only snapshot) for browser intents.
  sessionManager.updateTask(tabId, t => { t.status = 'inspecting'; });
  push(tabId, 'assistant', intent.type === 'research' ? 'Planning research and inspecting the current page...' : (intent.type === 'page_read' ? 'Reading the current page...' : 'Inspecting the current page and planning actions...'), { kind: 'status' });
  broadcastSessionUpdate(tabId);
  const initialInspect: any = await execTool(tabId, 'inspect_page', {}, intent);
  if (initialInspect?.success) {
    const snap = initialInspect.data as PageSnapshot;
    const st0 = sessionManager.get(tabId)?.currentTask?.agentState;
    messages.push({ role: 'user', content: 'Current page snapshot:\n' + compactSnapshotForModel(snap) + (st0 ? ('\n\nSTATE UPDATE (authoritative):\n' + buildContextPack(st0, snap)) : '') });
  } else if (intent.type !== 'research') {
    failTask(tabId, initialInspect?.error?.code || 'PAGE_NOT_SUPPORTED', initialInspect?.error?.message || 'Could not inspect page.', initialInspect?.error?.recovery || 'Reload page and retry.');
    return;
  } else {
    const st0 = sessionManager.get(tabId)?.currentTask?.agentState;
    messages.push({ role: 'user', content: 'Current page could not be inspected. You may navigate to relevant sources for research.' + (st0 ? ('\n\nSTATE UPDATE (authoritative):\n' + buildContextPack(st0)) : '') });
  }

  let lastActionFingerprint = '';
  let lastActionFailed = false;
  let lastAssistantText = '';
  let navigatedSinceInspect = false;

  for (let turn = 0; turn < settings.agent.maxPlanningTurns; turn++) {
    if (controller.signal.aborted) return;
    const t = sessionManager.get(tabId)?.currentTask; if (!t) return;
    if (t.status === 'cancelled') return;
    if (t.status === 'paused') { await waitWhilePaused(tabId, controller.signal); if (controller.signal.aborted) return; }
    if (Date.now() - t.startedAt > settings.agent.maxTaskDurationMs) { failTask(tabId, 'TASK_BUDGET_EXCEEDED', 'Task time limit reached.', 'Narrow the request or increase task timeout in Settings.'); return; }
    if (t.actionsUsed >= settings.agent.maxActionsPerTask) { failTask(tabId, 'TASK_BUDGET_EXCEEDED', 'Action limit reached.', 'Narrow the request or increase max actions in Settings.'); return; }
    if (t.noProgressCycles >= settings.agent.maxNoProgressCycles) { failTask(tabId, 'NO_PROGRESS', 'No progress after repeated attempts.', 'The page may have changed or blocked automation. Try a more specific instruction or handle the step manually.'); return; }

    sessionManager.updateTask(tabId, tk => { tk.status = 'planning'; tk.planningTurns = turn + 1; if (tk.agentState) { tk.agentState.executionBudget.planningTurnsUsed = turn + 1; tk.agentState.executionBudget.actionsUsed = tk.actionsUsed; } });
    broadcastSessionUpdate(tabId);

    let completion;
    try {
      sessionManager.updateTask(tabId, tk => { if (tk.agentState) tk.agentState.modelCalls = (tk.agentState.modelCalls || 0) + 1; });
      completion = await completeWithTools({ provider: settings.provider, messages: messages as any, tools: toolDefs as any, signal: controller.signal, maxTokens: settings.provider.maxOutputTokens });
    } catch (e: any) {
      if (controller.signal.aborted) return;
      failTask(tabId, mapStatusCode(e), friendlyProviderError(e), providerRecovery(e), toErrorMessage(e));
      return;
    }

    const assistantMsg: Msg = { role: 'assistant', content: completion.text || '' };
    if (completion.toolCalls.length) assistantMsg.tool_calls = completion.toolCalls.map(tc => ({ id: tc.id, type: 'function', function: { name: tc.name, arguments: tc.arguments } }));
    messages.push(assistantMsg);

    const assistantTextNorm = (completion.text || '').trim().toLowerCase();
    if (assistantTextNorm && assistantTextNorm === lastAssistantText) {
      sessionManager.updateTask(tabId, tk => { tk.noProgressCycles += 1; });
      recordDecision(tabId, 'REPLAN', 'Assistant repeated same response with no progress.', truncate(assistantTextNorm, 120), 'Change strategy or finish with available evidence.');
    }
    if (assistantTextNorm) lastAssistantText = assistantTextNorm;

    if (!completion.toolCalls.length) {
      const text = (completion.text || '').trim();
      if (text) push(tabId, 'assistant', text);
      const looksLikeToolJson = /"name"\s*:\s*"(done|request_user_input|click_element|fill_field|inspect_page|navigate_to|save_finding)"/.test(text) || /request_user_input\s*\{/.test(text) || /action\s*:\s*request_user_input/i.test(text);
      // Best-effort recovery: if model emitted a tool-like JSON/text for request_user_input/done, handle it.
      if (looksLikeToolJson) {
        // try JSON block first
        const jsonMatch = text.match(/\{[\s\S]*\}/);
        let recovered: any = null;
        if (jsonMatch) { try { recovered = JSON.parse(jsonMatch[0]); } catch {} }
        // fallback: pseudo syntax request_user_input{field:"x",question:"..."} or <|"|>...<|"|>
        if (!recovered && /request_user_input/.test(text)) {
          const grab = (k:string) => {
            const m = text.match(new RegExp(k + '\\s*[:=]\\s*(?:<\\|"\\|>)?\"([^\"]+)\"(?:<\\|"\\|>)?'))
              || text.match(new RegExp(k + '\\s*[:=]\\s*<\\|"\\|>([\\s\\S]*?)<\\|"\\|>'))
              || text.match(new RegExp(k + '\\s*[:=]\\s*([^,}\\n]+)'));
            return m?.[1]?.trim();
          };
          recovered = { name:'request_user_input', question: grab('question'), field: grab('field'), reason: grab('reason'), expectedFormat: grab('expectedFormat') };
        }
        if (recovered) {
          const maybeName = String(recovered?.name || recovered?.tool || (/request_user_input/.test(text) ? 'request_user_input' : ''));
          const maybeArgs = (recovered?.arguments && typeof recovered.arguments === 'object') ? recovered.arguments : (recovered?.args && typeof recovered.args === 'object' ? recovered.args : recovered);
          if (maybeName === 'request_user_input') {
            const question = String(maybeArgs?.question || recovered?.question || 'I need more information to continue.');
            recordDecision(tabId, 'ASK_USER', 'Recovered textual request_user_input.', question, 'Wait for user answer then continue.');
            const answer = await askUser(tabId, question, maybeArgs?.field || recovered?.field, maybeArgs?.reason || recovered?.reason, maybeArgs?.expectedFormat || recovered?.expectedFormat, controller.signal);
            if (answer === '__cancelled__' || controller.signal.aborted) return;
            sessionManager.updateTask(tabId, tk => { tk.pendingQuestion = undefined; tk.status = 'executing'; tk.facts[(maybeArgs?.field || recovered?.field || ('q_' + Date.now()))] = answer; if (tk.agentState) tk.agentState.lastObservation = 'User answered: ' + truncate(answer, 200); });
            push(tabId, 'user', answer);
            messages.push({ role: 'user', content: 'User answered: ' + answer + '. Continue. Use proper tool calls (not JSON text). Reinspect page if needed before acting.' });
            broadcastSessionUpdate(tabId);
            continue;
          }
          if (maybeName === 'done' && typeof (maybeArgs?.summary || recovered?.summary) === 'string') {
            messages.push({ role: 'user', content: 'You indicated done in text. Call the done tool properly now with the summary.' });
            continue;
          }
        }
      }
      if (looksLikeToolJson) sessionManager.updateTask(tabId, tk => { tk.noProgressCycles += 1; });
      messages.push({ role: 'user', content: 'Return a valid tool call (function call), not JSON/text. If finished or blocked, call the done tool. If you need info/confirmation, call request_user_input as a tool call.' });
      continue;
    }

    for (const tc of completion.toolCalls) {
      if (controller.signal.aborted) return;
      const t2 = sessionManager.get(tabId)?.currentTask; if (!t2 || t2.status === 'cancelled') return;
      if (t2.status === 'paused') { await waitWhilePaused(tabId, controller.signal); if (controller.signal.aborted) return; }

      const name = tc.name;
      let args: any = {};
      try { args = tc.arguments ? JSON.parse(tc.arguments) : {}; } catch { args = {}; }

      const decisionForTool = (tool:string): AgentDecision['decision'] => {
        if (tool === 'inspect_page' || tool === 'get_page_info' || tool === 'find_element') return 'OBSERVE';
        if (tool === 'navigate_to') return 'NAVIGATE';
        if (tool === 'go_back') return 'BACKTRACK';
        if (tool === 'extract_links' || tool === 'read_element' || tool === 'scroll_page' || tool === 'scroll_to_element' || tool === 'wait_for_condition') return 'EXTRACT';
        if (tool === 'save_finding') return 'SAVE_FINDING';
        if (tool === 'request_user_input') return 'ASK_USER';
        return 'CONTINUE';
      };
      if (name !== 'done') recordDecision(tabId, decisionForTool(name), 'Model selected next action.', name, 'Execute tool and evaluate result.', { tool: name, args, confidence: 0.7 });

      // Guard: avoid dumping the full user request into a search field (common failure mode).
      if ((intent.type === 'research' || intent.type === 'hybrid') && isPastingFullInstructionIntoSearch(name, args, String(sessionManager.get(tabId)?.currentTask?.agentState?.originalRequest || instruction))) {
        const v = String((args?.value ?? args?.text ?? '')).trim();
        recordDecision(tabId, 'TRY_ALTERNATIVE', 'Search/query text is too close to full instruction.', truncate(v, 120), 'Use a concise search query or navigate directly to the target site.', { tool:name, args });
        messages.push({ role: 'tool', tool_call_id: tc.id, name, content: JSON.stringify({ success:false, error:{ code:'INVALID_ACTION_ARGS', message:'Query/text is too long or copies the full user instruction. Use a concise, goal-focused query instead.', recovery:'Extract the key search terms (e.g. "system design playlist") or navigate directly to the most relevant site (e.g. youtube.com) and then search there.' } }) });
        continue;
      }

      if (name === 'done') {
        const summary = String(args.summary || completion.text || 'Done.');
        const status = String(args.status || 'completed');
        const state = sessionManager.get(tabId)?.currentTask?.agentState;
        // For research/hybrid, ensure we return a real synthesized answer when possible.
        if ((intent.type === 'research' || intent.type === 'hybrid') && status === 'completed') {
          const findings = state?.findings || [];
          const visited = state?.visitedPages?.length || 0;
          const hasSynthesis = summary.length > 120 && /source|http|unknown|limitation|compare|recommend|sources/i.test(summary);
          const snap = sessionManager.get(tabId)?.currentTask?.lastSnapshot;
          const ctx = snap ? compactSnapshotForModel(snap) : '';
          if (!isResearchEvidenceSufficient(findings.length, visited, t2.actionsUsed)) {
            recordDecision(tabId, 'CONTINUE', 'Done called without enough evidence.', 'findings=0 visited=' + visited, 'Collect evidence before completing.');
            messages.push({ role: 'tool', tool_call_id: tc.id, name, content: JSON.stringify({ success:false, error:{ code:'EVIDENCE_REQUIRED', message:'Research is not complete: no saved findings and insufficient browsing evidence.', recovery:'Navigate/search relevant sources, inspect pages, save_finding with URLs/evidence, then call done.' } }) });
            continue;
          }
          let finalText = summary;
          if ((!hasSynthesis && findings.length > 0) || (findings.length === 0)) {
            try { finalText = await synthesizeResearchAnswer(settings, instruction, findings, ctx); } catch { /* keep summary */ }
          }
          if (findings.length > 0 && !/Sources?:/i.test(finalText)) {
            finalText += '\n\nSources:\n' + findings.slice(0, 8).map(f => '- ' + (f.source.pageTitle||'Source') + ' (' + f.source.url + ')').join('\n');
          }
          if (findings.length > 0 && !/Unknowns|Limitations/i.test(finalText)) {
            finalText += '\n\nUnknowns/limitations: Verify live details on the source pages; evidence is limited to visited pages.';
          }
          if (findings.length === 0 && !/Unknowns|Limitations|could not|unable|blocked/i.test(finalText)) {
            finalText += '\n\nUnknowns/limitations: No structured findings were saved; verify this answer from the visited pages.';
          }
          recordDecision(tabId, 'COMPLETE', 'Task completed.', 'research/hybrid synthesis ready', 'Return answer to user.');
          sessionManager.updateTask(tabId, t => { t.status = 'completed'; t.summary = finalText; if (t.agentState) { t.agentState.lastObservation = 'Completed with synthesis.'; t.agentState.currentPlan?.steps.forEach(s => { if (s.status !== 'failed') s.status = 'completed'; }); t.plan = (t.agentState.currentPlan?.steps || []).map(s => ({ id: s.id, description: s.description, status: s.status === 'completed' ? 'done' : s.status === 'failed' ? 'failed' : 'pending' })); } });
          push(tabId, 'assistant', finalText);
          sessionManager.setAbort(tabId, undefined);
          broadcastSessionUpdate(tabId);
          return;
        }
        recordDecision(tabId, status === 'needs_user' ? 'ASK_USER' : (status === 'completed' ? 'COMPLETE' : 'REJECT'), 'Model finished with status ' + status, summary, 'Return status to user.');
        sessionManager.updateTask(tabId, t => { t.status = status === 'needs_user' ? 'waiting_for_user' : status === 'failed' ? 'failed' : status === 'unsupported' ? 'unsupported' : 'completed'; t.summary = summary; if (t.agentState) { t.agentState.lastObservation = summary; if (status==='completed') t.agentState.currentPlan?.steps.forEach(s => { if (s.status !== 'failed') s.status = 'completed'; }); t.plan = (t.agentState.currentPlan?.steps || []).map(s => ({ id: s.id, description: s.description, status: s.status === 'completed' ? 'done' : s.status === 'running' ? 'active' : s.status === 'failed' ? 'failed' : 'pending' })); } });
        push(tabId, 'assistant', summary);
        sessionManager.setAbort(tabId, undefined);
        broadcastSessionUpdate(tabId);
        return;
      }

      if (name === 'request_user_input') {
        const question = String(args.question || 'I need more information to continue.');
        recordDecision(tabId, 'ASK_USER', 'Agent requested user input.', question, 'Wait for user answer then continue.');
        const answer = await askUser(tabId, question, args.field, args.reason, args.expectedFormat, controller.signal);
        if (answer === '__cancelled__' || controller.signal.aborted) return;
        sessionManager.updateTask(tabId, tk => { tk.pendingQuestion = undefined; tk.status = 'executing'; tk.facts[args.field || ('q_' + Date.now())] = answer; if (tk.agentState) tk.agentState.lastObservation = 'User answered: ' + truncate(answer, 200); });
        push(tabId, 'user', answer);
        messages.push({ role: 'tool', tool_call_id: tc.id, name, content: JSON.stringify({ ok: true, answer }) });
        messages.push({ role: 'user', content: 'User answered: ' + answer + '. Continue. Reinspect page if needed before acting.' });
        broadcastSessionUpdate(tabId);
        continue;
      }

      if (!isAllowedForIntent(name, intent)) {
        messages.push({ role: 'tool', tool_call_id: tc.id, name, content: JSON.stringify({ success: false, error: { code: 'PERMISSION_DENIED', message: 'Tool not allowed for intent ' + intent.type, recovery: 'Choose an allowed tool.' } }) });
        continue;
      }

      if (name === 'scroll_page' && (sessionManager.get(tabId)?.currentTask?.scrollActions ?? 0) >= settings.agent.maxScrollActions) {
        messages.push({ role: 'tool', tool_call_id: tc.id, name, content: JSON.stringify({ success: false, error: { code: 'TASK_BUDGET_EXCEEDED', message: 'Scroll limit reached.', recovery: 'Stop scrolling and summarize.' } }) });
        continue;
      }

      if (navigatedSinceInspect && shouldForceInspectAfterNav(name)) {
        recordDecision(tabId, 'REINSPECT', 'Navigation happened; snapshot may be stale.', name, 'Inspect page before acting.', { tool: name, args });
        messages.push({ role: 'tool', tool_call_id: tc.id, name, content: JSON.stringify({ success: false, error: { code: 'ELEMENT_STALE', message: 'Page changed after navigation. Inspect the page before using this tool.', recovery: 'Call inspect_page now, then retry using fresh refs.' } }) });
        continue;
      }

      // Research guard: don't let the model "finish" by blindly clicking random search results before evidence exists.
      if ((intent.type === 'research' || intent.type === 'hybrid') && name === 'click_element') {
        const stNow = sessionManager.get(tabId)?.currentTask?.agentState;
        const fcount = stNow?.findings?.length || 0;
        const visited = stNow?.visitedPages?.length || 0;
        const reason = String(args?.reason || '').toLowerCase();
        const looksLikeResultOpen = /(result|video|open|first|top|candidate|listing)/.test(reason);
        if (fcount === 0 && visited <= 2 && looksLikeResultOpen) {
          // allow, but force follow-up evidence capture
          recordDecision(tabId, 'VERIFY', 'Opening candidate result; evidence must be captured next.', String(args?.reason || 'click result'), 'After opening, inspect/read and save_finding.', { tool:name, args });
        }
      }

      const cons = isConsequential(name, args);
      const isFinalSubmitLike = name === 'click_element' && /(submit|send|apply|purchase|buy|checkout|place order|confirm|pay|delete|publish|post)/i.test(String(args.reason || '') + ' ' + JSON.stringify(args));
      const needsApproval = settings.agent.askBeforeConsequentialActions && intent.type !== 'page_read' && (
        isFinalSubmitLike ||
        (name === 'navigate_to' && intent.type !== 'research') ||
        (name !== 'navigate_to' && cons.yes)
      );
      if (needsApproval) {
        recordDecision(tabId, 'ASK_USER', 'Approval required before consequential action.', name + ' ' + cons.reason, 'Wait for user approval.');
        const approved = await requestApproval(tabId, name, truncate(JSON.stringify(args), 300), args.ref || args.url, cons.reason + ' Approve to continue, or reject to stop this action.', controller.signal);
        sessionManager.updateTask(tabId, tk => { tk.pendingApproval = undefined; tk.status = 'executing'; });
        broadcastSessionUpdate(tabId);
        if (!approved) {
          recordDecision(tabId, 'REJECT', 'User rejected consequential action.', name, 'Ask for alternative or stop.');
          push(tabId, 'assistant', 'Action rejected by user.', { kind: 'status' });
          messages.push({ role: 'tool', tool_call_id: tc.id, name, content: JSON.stringify({ success: false, error: { code: 'USER_CANCELLED', message: 'User rejected this action.', recovery: 'Ask the user what to do instead or choose a non-consequential alternative.' } }) });
          continue;
        }
        recordDecision(tabId, 'CONTINUE', 'User approved consequential action.', name, 'Execute approved action.');
      }

      const fp = name + ':' + JSON.stringify(args);
      if (fp === lastActionFingerprint && lastActionFailed) {
        sessionManager.updateTask(tabId, tk => { tk.noProgressCycles += 1; if (tk.agentState) tk.agentState.failedStrategies.push(fp); });
        recordDecision(tabId, 'TRY_ALTERNATIVE', 'Same action repeated after failure.', name + ' failed twice with same args', 'Choose a different strategy/tool/target.');
        recordRecovery(tabId, 'Repeated failed action: ' + name, 'Try alternative strategy', 'NO_PROGRESS');
        const replanned = await maybeReplan(tabId, 'Repeated failed action: ' + name, controller.signal);
        messages.push({ role: 'tool', tool_call_id: tc.id, name, content: JSON.stringify({ success: false, error: { code: 'NO_PROGRESS', message: 'Same action repeated after failure.', recovery: replanned ? 'A new plan was created. Follow it and inspect before acting.' : 'Choose a different approach, inspect again, backtrack, or stop.' } }) });
        if (replanned) {
          const st = sessionManager.get(tabId)?.currentTask?.agentState;
          if (st?.currentPlan) messages.push({ role: 'user', content: 'Replanned. New plan:\n' + st.currentPlan.steps.map((s,i)=> (i+1)+'. '+s.description).join('\n') + '\nInspect page if needed and continue.' });
        }
        continue;
      }

      sessionManager.updateTask(tabId, tk => { tk.status = name === 'inspect_page' ? 'inspecting' : 'executing'; tk.actionsUsed += 1; if (name === 'scroll_page') tk.scrollActions += 1; if (tk.agentState) { tk.agentState.currentAction = name; tk.agentState.executionBudget.actionsUsed = tk.actionsUsed; } });
      markStepRunningForTool(tabId, name);
      broadcastSessionUpdate(tabId);

      let result: any;
      try { result = await execTool(tabId, name, args, intent); } catch (e: any) {
        result = { success: false, error: { code: 'UNKNOWN_ERROR', message: toErrorMessage(e), recovery: 'Retry or inspect the page again.' } };
      }

      const evidence = result?.verification?.evidence || result?.error?.message || (result?.success ? 'ok' : 'failed');
      push(tabId, 'assistant', name + ': ' + truncate(String(evidence), 220), { kind: 'status' });

      const progressed = result?.success && (result?.changed !== false || ['inspect_page','get_page_info','extract_links','read_element','find_element','wait_for_condition','save_finding'].includes(name));
      sessionManager.updateTask(tabId, tk => {
        tk.lastProgressAt = Date.now();
        if (!result?.success) { tk.retriesUsed += 1; if (fp === lastActionFingerprint) tk.noProgressCycles += 1; }
        else if (progressed) { tk.noProgressCycles = 0; }
        if (tk.agentState) {
          tk.agentState.lastObservation = name + ': ' + truncate(String(evidence), 300);
          addActionRecord(tk.agentState, { id: uid('actr'), at: Date.now(), tool: name, argsSummary: truncate(JSON.stringify(args), 220), success: !!result?.success, changed: !!result?.changed, evidence: truncate(String(evidence), 300), errorCode: result?.error?.code });
          if (result?.success) { tk.agentState.currentAction = undefined; }
        }
      });
      // basic plan step status tracking
      sessionManager.updateTask(tabId, tk => {
        if (!tk.agentState?.currentPlan) return;
        const p = tk.agentState.currentPlan;
        const mark = (pred: (d:string)=>boolean, status: 'running'|'completed'|'failed') => {
          const step = p.steps.find(s => s.status !== 'completed' && pred(s.description.toLowerCase()));
          if (step) { step.status = status; if (status==='completed') tk.agentState!.completedStepIds.push(step.id); if (status==='failed') tk.agentState!.failedStepIds.push(step.id); }
        };
        if (!result?.success) {
          if (name === 'inspect_page') mark(d=>d.includes('inspect')||d.includes('read the current page'), 'failed');
        } else {
          if (name === 'inspect_page') mark(d=>d.includes('inspect')||d.includes('read the current page')||d.includes('extract relevant information'), 'completed');
          if (name === 'save_finding') mark(d=>d.includes('save key findings')||d.includes('collect evidence'), 'completed');
          if (name === 'navigate_to' || name === 'go_back') mark(d=>d.includes('navigate')||d.includes('backtrack'), 'completed');
          if (['click_element','fill_field','type_text','select_option','set_checkbox','press_key','scroll_page','scroll_to_element'].includes(name)) mark(d=>d.includes('act step')||d.includes('interact')||d.includes('execute the requested action'), 'completed');
        }
        tk.plan = p.steps.map(s => ({ id: s.id, description: s.description, status: s.status === 'completed' ? 'done' : s.status === 'running' ? 'active' : s.status === 'failed' ? 'failed' : 'pending' }));
      });

      if (!result?.success) {
        const code = result?.error?.code || 'UNKNOWN_ERROR';
        recordRecovery(tabId, name + ' failed: ' + truncate(String(evidence), 200), String(result?.error?.recovery || 'Try alternative'), code);
        if (code === 'INVALID_ACTION_ARGS') {
          recordDecision(tabId, 'REINSPECT', 'Tool called with invalid/missing args.', String(evidence), 'Use refs/args from latest inspect_page/find_element result.');
          sessionManager.updateTask(tabId, tk => { tk.noProgressCycles += 1; });
        } else if (code === 'ELEMENT_NOT_FOUND' || code === 'STALE_ELEMENT' || code === 'AMBIGUOUS_TARGET') {
          recordDecision(tabId, 'REINSPECT', 'Target element issue.', String(evidence), 'Inspect page and resolve a fresh element ref.');
        } else if (code === 'NAVIGATION_FAILED' || code === 'ACTION_TIMEOUT') {
          recordDecision(tabId, 'TRY_ALTERNATIVE', 'Navigation/action timeout or failure.', String(evidence), 'Try a different path or wait/reinspect.');
        } else if (code === 'PERMISSION_DENIED') {
          recordDecision(tabId, 'TRY_ALTERNATIVE', 'Tool blocked by policy.', String(evidence), 'Use an allowed tool for this intent.');
          sessionManager.updateTask(tabId, tk => { tk.noProgressCycles += 1; });
        } else {
          recordDecision(tabId, 'TRY_ALTERNATIVE', 'Tool failed.', String(evidence), 'Adjust strategy based on error.');
        }
        const replanned = await maybeReplan(tabId, 'Tool failure: ' + name + ' (' + code + ')', controller.signal);
        if (replanned) {
          const st = sessionManager.get(tabId)?.currentTask?.agentState;
          if (st?.currentPlan) messages.push({ role: 'user', content: 'Replanned after failure. New plan:\n' + st.currentPlan.steps.map((s,i)=> (i+1)+'. '+s.description).join('\n') + '\nUse only allowed tools and valid args.' });
        }
      } else {
        if (name === 'inspect_page') recordDecision(tabId, 'CONTINUE', 'Page inspected.', String(evidence), 'Use snapshot to choose next step.');
        else if (name === 'save_finding') recordDecision(tabId, 'SAVE_FINDING', 'Finding saved.', String(evidence), 'Continue collecting or synthesize if sufficient.');
        else if (name === 'go_back') recordDecision(tabId, 'BACKTRACK', 'Went back to previous page.', String(evidence), 'Inspect page and try alternative path.');
        else if (name === 'navigate_to') recordDecision(tabId, 'REINSPECT', 'Navigation happened.', String(evidence), 'Inspect page before acting.');
        else recordDecision(tabId, 'CONTINUE', 'Action/tool succeeded.', String(evidence), 'Continue toward goal.');
      }
      lastActionFingerprint = fp;
      lastActionFailed = !result?.success;

      messages.push({ role: 'tool', tool_call_id: tc.id, name, content: truncate(JSON.stringify(result), 4000) });

      if (result?.success && (name === 'navigate_to' || name === 'go_back')) navigatedSinceInspect = true;
      if (result?.success && (name === 'click_element' || name === 'navigate_to' || name === 'go_back') && (result?.data?.navigated || navigatedSinceInspect || name === 'go_back')) {
        messages.push({ role: 'user', content: 'Navigation or major page change likely occurred. Inspect the page again before next action. Do not reuse stale refs.' });
      }
      if (name === 'inspect_page') navigatedSinceInspect = false;
      if (!result?.success && result?.error?.code === 'FORM_CONSTRAINT_VIOLATION') {
        messages.push({ role: 'user', content: 'Action failed due to constraint: ' + result.error.message + '. Ask the user for a corrected value if needed.' });
      }
      if (!result?.success && result?.error?.code === 'INVALID_ACTION_ARGS') {
        messages.push({ role: 'user', content: 'Tool args invalid. Use only refs from the latest inspect_page/find_element result. If no valid ref exists, use navigate_to/extract_links/read_element instead of guessing.' });
      }

        // Adaptive context refresh + research evidence gate.
      const stateNow = sessionManager.get(tabId)?.currentTask?.agentState;
      const snapNow = sessionManager.get(tabId)?.currentTask?.lastSnapshot;
      if (stateNow) {
        messages.push({ role: 'user', content: 'STATE UPDATE (authoritative):\n' + buildContextPack(stateNow, snapNow) + '\n\nDecide the next best action from this state. Do not repeat failed actions.' });
      }
      if ((intent.type === 'research' || intent.type === 'hybrid')) {
        const fcount = stateNow?.findings?.length || 0;
        const acts = sessionManager.get(tabId)?.currentTask?.actionsUsed || 0;
        if (name === 'save_finding' && fcount >= 3) {
          recordDecision(tabId, 'VERIFY', 'Multiple findings collected.', 'findings=' + fcount, 'Verify/synthesize if sufficient; otherwise collect one more authoritative source.');
          messages.push({ role: 'user', content: 'You have collected multiple findings. If evidence is sufficient, synthesize and call done. If not, gather one more authoritative source or verify contradictions.' });
        } else if (fcount === 0 && acts >= 6) {
          recordDecision(tabId, 'TRY_ALTERNATIVE', 'No findings saved after several actions.', 'actions=' + acts, 'Change strategy: navigate to a better source or extract/save evidence.');
          messages.push({ role: 'user', content: 'No findings saved yet. If relevant results are visible, extract/read them and call save_finding with sourceUrl+evidenceText. If the current path is irrelevant, backtrack or navigate to a better source.' });
        }
      }

      if (messages.length > 40) {
        const sys = messages[0]!;
        const tail = messages.slice(-28);
        messages.splice(0, messages.length, sys, { role: 'user', content: 'Task context summary: ' + truncate(instruction, 400) + '. Intent=' + intent.type + '. Continue carefully.' }, ...tail);
      }
    }
  }

  // If research ran out of turns, still synthesize what we have.
  const st = sessionManager.get(tabId)?.currentTask?.agentState;
  recordDecision(tabId, 'REJECT', 'Planning turn budget reached.', 'turn limit reached', 'Synthesize partial findings or report limitation.');
  if ((intent.type === 'research' || intent.type === 'hybrid') && st && (st.findings.length > 0 || st.visitedPages.length > 0)) {
    try {
      let synthesized = await synthesizeResearchAnswer(settings, instruction, st.findings || [], sessionManager.get(tabId)?.currentTask?.lastSnapshot?.mainText || '');
      if (st.findings?.length && !/Sources?:/i.test(synthesized)) {
        synthesized += '\n\nSources:\n' + st.findings.slice(0,8).map(f => '- ' + f.source.pageTitle + ' (' + f.source.url + ')').join('\n');
      }
      if (!/Unknowns|Limitations/i.test(synthesized)) synthesized += '\n\nUnknowns/limitations: Stopped due to turn/time budget before full verification.';
      sessionManager.updateTask(tabId, tk => { tk.status = 'completed'; tk.summary = synthesized; if (tk.agentState) tk.agentState.lastObservation = 'Partial synthesis returned after budget limit.'; });
      push(tabId, 'assistant', synthesized || 'Research ended before full completion. Partial findings were collected.');
      sessionManager.setAbort(tabId, undefined);
      broadcastSessionUpdate(tabId);
      return;
    } catch {}
  }
  sessionManager.updateTask(tabId, t => { if (t.agentState?.currentPlan) { t.agentState.currentPlan.steps.forEach(s => { if (s.status === 'running' || s.status === 'pending') s.status = 'failed'; }); t.plan = t.agentState.currentPlan.steps.map(s => ({ id:s.id, description:s.description, status: s.status==='completed'?'done': s.status==='failed'?'failed':'pending' })); } });
  failTask(tabId, 'TASK_BUDGET_EXCEEDED', 'Planning turn limit reached.', 'Narrow the request or increase planning turns in Settings.');
}
