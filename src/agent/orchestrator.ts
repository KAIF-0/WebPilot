import type { PageSnapshot, IntentClassification, Finding } from '../shared/types';
import { uid, isRestrictedUrl, truncate } from '../shared/utils';
import { getSettings } from '../storage/settings-store';
import { sessionManager } from '../background/session-manager';
import { ensureContentScript, broadcastSessionUpdate } from '../background/messaging';
import { completeWithTools } from '../ai/openai-client';
import { toErrorMessage } from '../shared/errors';
import { classifyIntent } from './intent';
import { buildPlanWithModel, validatePlanCapabilities } from './planner';
import { isAllowedForIntent } from './tool-policy';
import { getToolDefinitionsForIntent } from './capabilities';
import { buildContextPack } from './context-pack';
import { compactSnapshotForModel } from './prompt';
import { addActionRecord } from './state-store';
import { shouldForceInspectAfterNav, buildRecoveryHint, isPastingFullInstructionIntoSearch, decisionForTool } from './decision-engine';
import { execTool } from './tool-runner';
import { isConsequentialAction, needsApproval } from './safety';
import { buildPostToolStateMessage } from './executor';
import { suggestAlternativeSource } from './recovery';
import { maybeAutoAdvanceResearch } from './research-monitor';
import { buildInitialMessages, type TurnMessage } from './turn-context';
import { routeNonBrowserIntent } from './task-router';
import { looksRelevantToRequest } from './evaluator';
import { checkResearchEvidence, composeFinalAnswer, finalizePartialResearch, finalizePlainDone } from './completion';
import { recordDecision, recordRecovery, markStepRunningForTool, applyResultToPlan } from './task-records';
import { mapStatusCode, friendlyProviderError, providerRecovery } from './provider-errors';
import { makeTask, makeAgentState } from './task-state-factory';

export { cancelTask, pauseTask, resumeTask, answerQuestion, resolveApproval } from './task-control';
import { askUser, requestApproval, waitWhilePaused, failTask } from './task-control';
import { maybeReplan } from './replan-controller';
import { push } from './chat';

// Tool definitions are derived from capability registry (single source).

function toolDefsForIntent(intent: IntentClassification) {
  return getToolDefinitionsForIntent(intent.type).filter(t => isAllowedForIntent(t.name, intent));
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
  const route = await routeNonBrowserIntent({ tabId, instruction, intent, settings, controller, conversation: session.conversation });
  if (route.kind === 'handled') return;
  if (route.kind === 'reclarify') {
    sessionManager.setAbort(tabId, undefined);
    await runTask(tabId, route.newInstruction);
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
  type Msg = TurnMessage;
  const messages: Msg[] = buildInitialMessages({ intent, plan, instruction, recentConversation, previousTask });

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
  const recentActionSigs: string[] = [];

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

      if (name !== 'done') recordDecision(tabId, decisionForTool(name) as any, 'Model selected next action.', name, 'Execute tool and evaluate result.', { tool: name, args, confidence: 0.7 });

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
          const snap = sessionManager.get(tabId)?.currentTask?.lastSnapshot;
          const ctx = snap ? compactSnapshotForModel(snap) : '';
          const pendingV = state?.pendingVerification;
          const hasRecentFinding = findings.some(f => !pendingV?.at || (f.source?.observedAt || 0) >= pendingV.at - 1000);
          const stCp = sessionManager.get(tabId)?.currentTask?.agentState?.checkpoints?.slice(-1)[0]?.url;
          const gate = checkResearchEvidence({ findingsCount: findings.length, visitedPages: visited, actionsUsed: t2.actionsUsed, summary, pendingVerification: !!pendingV, hasRecentFinding, pendingReason: pendingV?.reason, checkpointUrl: stCp });
          if (!gate.ok) {
            recordDecision(tabId, gate.decision, gate.decisionReason, gate.reason, gate.blockedBy === 'pending' ? 'Inspect/read page and save_finding before done.' : 'Collect evidence before completing.');
            messages.push({ role: 'tool', tool_call_id: tc.id, name, content: JSON.stringify({ success:false, error:{ code: gate.code, message: gate.message, recovery: gate.recovery } }) });
            continue;
          }
          const finalText = await composeFinalAnswer(settings, instruction, findings, ctx, summary);
          recordDecision(tabId, 'COMPLETE', 'Task completed.', 'research/hybrid synthesis ready', 'Return answer to user.');
          sessionManager.updateTask(tabId, t => { t.status = 'completed'; t.summary = finalText; if (t.agentState) { t.agentState.lastObservation = 'Completed with synthesis.'; t.agentState.currentPlan?.steps.forEach(s => { if (s.status !== 'failed') s.status = 'completed'; }); t.plan = (t.agentState.currentPlan?.steps || []).map(s => ({ id: s.id, description: s.description, status: s.status === 'completed' ? 'done' : s.status === 'failed' ? 'failed' : 'pending' })); } });
          push(tabId, 'assistant', finalText);
          sessionManager.setAbort(tabId, undefined);
          broadcastSessionUpdate(tabId);
          return;
        }
        finalizePlainDone(tabId, summary, status);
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
        const looksLikeResultOpen = /(result|video|open|first|top|candidate|listing|playlist|channel)/.test(reason);
        if (looksLikeResultOpen) {
          sessionManager.updateTask(tabId, t => { if (t.agentState) t.agentState.pendingVerification = { kind: 'opened_result', reason: String(args?.reason || 'Opened candidate result'), url: t.lastSnapshot?.url, at: Date.now() }; });
          recordDecision(tabId, 'VERIFY', 'Opening candidate result; evidence must be captured next.', String(args?.reason || 'click result'), 'After opening, inspect/read and save_finding before concluding.', { tool:name, args });
        } else if (fcount === 0 && visited <= 2) {
          recordDecision(tabId, 'CONTINUE', 'Clicking during early research.', String(args?.reason || 'click'), 'After click inspect and capture evidence if relevant.');
        }
      }

      const cons = isConsequentialAction(name, args);
      const approval = needsApproval({ name, args, intent, askBeforeConsequentialActions: settings.agent.askBeforeConsequentialActions });
      if (approval.required) {
        recordDecision(tabId, 'ASK_USER', 'Approval required before consequential action.', name + ' ' + cons.reason, 'Wait for user approval.');
        const approved = await requestApproval(tabId, name, truncate(JSON.stringify(args), 300), args.ref || args.url, (approval.reason || cons.reason || 'This action may have side effects.') + ' Approve to continue, or reject to stop this action.', controller.signal);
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
      recentActionSigs.push(fp);
      if (recentActionSigs.length > 12) recentActionSigs.splice(0, recentActionSigs.length - 12);
      const repeatedFail = (fp === lastActionFingerprint && lastActionFailed) || (recentActionSigs.slice(-3).length === 3 && recentActionSigs.slice(-3).every(s => s === fp) && lastActionFailed);
      if (repeatedFail) {
        sessionManager.updateTask(tabId, tk => { tk.noProgressCycles += 1; if (tk.agentState) tk.agentState.failedStrategies.push(fp); });
        recordDecision(tabId, 'TRY_ALTERNATIVE', 'Same action repeated after failure.', name + ' failed twice with same args', 'Choose a different strategy/tool/target.');
        recordRecovery(tabId, 'Repeated failed action: ' + name, 'Try alternative strategy', 'NO_PROGRESS');
        const replanned = await maybeReplan(tabId, 'Repeated failed action: ' + name, controller.signal);
        const stCp = sessionManager.get(tabId)?.currentTask?.agentState?.checkpoints?.slice(-1)[0]?.url;
        const alt = suggestAlternativeSource(instruction, sessionManager.get(tabId)?.url || stCp || '');
        const currentUrl = String(sessionManager.get(tabId)?.url || stCp || '');
        const altHost = (() => { try { return alt.navigateTo ? new URL(alt.navigateTo).hostname.replace(/^www\./,'') : ''; } catch { return ''; } })();
        const onAltHost = altHost && currentUrl.includes(altHost);
        const alreadyAutoNav = (sessionManager.get(tabId)?.currentTask?.agentState?.recoveryHistory || []).some(r => (r.issue||'').includes('auto-alt-source') && (r.recovery||'').includes(alt.navigateTo||'___'));
        if (alt.navigateTo && !onAltHost && !alreadyAutoNav) {
          recordDecision(tabId, 'BACKTRACK', 'Auto recovery after repeated failure.', alt.navigateTo, 'Navigate to alternative source and inspect.');
          recordRecovery(tabId, 'auto-alt-source: repeated failure', alt.navigateTo, 'NO_PROGRESS');
          const navRes: any = await execTool(tabId, 'navigate_to', { url: alt.navigateTo }, intent);
          sessionManager.updateTask(tabId, t => { t.lastSnapshot = undefined; if (t.agentState) t.agentState.lastObservation = (t.agentState.lastObservation || '') + ' [stale snapshot]'; });
          navigatedSinceInspect = true;
          if (navRes?.success) sessionManager.updateTask(tabId, tk => { tk.noProgressCycles = 0; });
          messages.push({ role: 'tool', tool_call_id: tc.id, name, content: JSON.stringify({ success:false, error:{ code:'NO_PROGRESS', message:'Same action repeated after failure. Auto-switched to alternative source.', recovery: buildRecoveryHint(stCp) + ' Navigated to ' + alt.navigateTo + '. Inspect page now.' }, autoRecovery: { navigatedTo: alt.navigateTo, navResult: navRes } }) });
          messages.push({ role: 'user', content: 'SYSTEM AUTO-RECOVERY: switched to ' + alt.navigateTo + ' after repeated failure. You MUST inspect_page now before acting.' });
          continue;
        }
        messages.push({ role: 'tool', tool_call_id: tc.id, name, content: JSON.stringify({ success: false, error: { code: 'NO_PROGRESS', message: 'Same action repeated after failure.', recovery: (replanned ? 'A new plan was created. ' : '') + buildRecoveryHint(stCp) + ' ' + alt.reason + (alt.navigateTo ? (' Suggested navigate_to: ' + alt.navigateTo + '.') : '') + ' Choose a different selector/strategy, inspect again, or stop.' } }) });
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
      applyResultToPlan(tabId, name, result);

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
        else if (name === 'save_finding') {
          recordDecision(tabId, 'SAVE_FINDING', 'Finding saved.', String(evidence), 'Continue collecting or synthesize if sufficient.');
          sessionManager.updateTask(tabId, t => { if (t.agentState?.pendingVerification?.kind === 'evidence') t.agentState.pendingVerification = undefined; });
        }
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
      if (name === 'inspect_page') {
        navigatedSinceInspect = false;
        const pv = sessionManager.get(tabId)?.currentTask?.agentState?.pendingVerification;
        if (pv && (pv.kind === 'opened_result' || pv.kind === 'post_navigation')) {
          const snap = sessionManager.get(tabId)?.currentTask?.lastSnapshot;
          const relevant = looksRelevantToRequest(instruction, String(snap?.title || ''), String(snap?.url || ''), String(snap?.mainText || ''));
          sessionManager.updateTask(tabId, t => { if (t.agentState) t.agentState.pendingVerification = { kind:'evidence', reason: relevant ? 'Opened page inspected; capture evidence before completing.' : 'Opened page may be irrelevant; verify and backtrack if needed.', url: t.lastSnapshot?.url, at: Date.now() }; });
          if (relevant) {
            recordDecision(tabId, 'VERIFY', 'Page inspected after opening/navigation; appears relevant.', sessionManager.get(tabId)?.url || '', 'Read/extract and save_finding before done.');
            messages.push({ role: 'user', content: 'VERIFICATION REQUIRED: Opened page appears relevant. Extract/read the key content and call save_finding (sourceUrl+evidenceText) before done.' });
          } else {
            recordDecision(tabId, 'BACKTRACK', 'Opened page may be irrelevant to request.', sessionManager.get(tabId)?.url || '', 'Go back or try a different result/source.');
            const alt = suggestAlternativeSource(instruction, String(snap?.url || ''));
            messages.push({ role: 'user', content: 'VERIFICATION: Opened page may not match the request. Do NOT claim success. Go back or navigate to a better source. ' + alt.reason + (alt.navigateTo ? (' Suggested navigate_to: ' + alt.navigateTo) : '') });
          }
        }
      }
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
        messages.push({ role: 'user', content: buildPostToolStateMessage(buildContextPack(stateNow, snapNow)) });
      }
      if ((intent.type === 'research' || intent.type === 'hybrid')) {
        const currentUrl = String(sessionManager.get(tabId)?.url || stateNow?.visitedPages?.slice(-1)[0]?.url || '');
        const rm = await maybeAutoAdvanceResearch({
          tabId,
          instruction,
          saveFinding: name === 'save_finding',
          findingsCount: stateNow?.findings?.length || 0,
          actionsUsed: sessionManager.get(tabId)?.currentTask?.actionsUsed || 0,
          currentUrl,
          recoveryHistory: stateNow?.recoveryHistory || [],
          recordDecision: (d, r, o, n) => recordDecision(tabId, d, r, o, n),
          recordRecovery: (i, r, c) => recordRecovery(tabId, i, r, c),
          navigate: (url) => execTool(tabId, 'navigate_to', { url }, intent),
          markStale: () => sessionManager.updateTask(tabId, t => { t.lastSnapshot = undefined; if (t.agentState) t.agentState.lastObservation = (t.agentState.lastObservation || '') + ' [stale snapshot]'; }),
          resetProgress: () => sessionManager.updateTask(tabId, tk => { tk.noProgressCycles = 0; }),
        });
        if (rm.navigated) navigatedSinceInspect = true;
        for (const m of rm.messages) messages.push({ role: 'user', content: m });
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
      const synthesized = await finalizePartialResearch(settings, instruction, st.findings || [], sessionManager.get(tabId)?.currentTask?.lastSnapshot?.mainText || '');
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
