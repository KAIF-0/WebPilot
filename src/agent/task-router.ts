import type { IntentClassification, ChatMessage } from '../shared/types';
import { truncate } from '../shared/utils';
import { sessionManager } from '../background/session-manager';
import { broadcastSessionUpdate } from '../background/messaging';
import { completeText } from '../ai/openai-client';
import { toErrorMessage } from '../shared/errors';
import { mapStatusCode, friendlyProviderError, providerRecovery } from './provider-errors';
import { push } from './chat';
import { askUser, failTask } from './task-control';

export type RouteResult =
  | { kind: 'handled' }
  | { kind: 'reclarify'; newInstruction: string }
  | { kind: 'continue' };

export async function routeNonBrowserIntent(args: {
  tabId: number;
  instruction: string;
  intent: IntentClassification;
  settings: any;
  controller: AbortController;
  conversation: ChatMessage[];
}): Promise<RouteResult> {
  const { tabId, instruction, intent, settings, controller, conversation } = args;

  if (intent.type === 'general') {
    try {
      const res = await completeText({
        provider: settings.provider,
        messages: [
          { role: 'system', content: 'You are WebPilot. Answer the user clearly and factually. No browser actions are available/needed.' },
          ...conversation.filter(m => (m.role === 'user' || m.role === 'assistant') && m.content !== instruction).slice(-8).map(m => ({ role: m.role as 'user' | 'assistant', content: truncate(m.content, 1500) })),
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
      return { kind: 'handled' };
    } catch (e: any) {
      if (controller.signal.aborted) return { kind: 'handled' };
      failTask(tabId, mapStatusCode(e), friendlyProviderError(e), providerRecovery(e), toErrorMessage(e));
      return { kind: 'handled' };
    }
  }

  if (intent.type === 'clarification_required') {
    const q = intent.explanation || 'I need a bit more detail to proceed safely.';
    const answer = await askUser(tabId, q + '\n\nWhat exactly do you want me to do?', 'clarification', 'Intent is ambiguous.', 'A specific instruction', controller.signal);
    if (answer === '__cancelled__' || controller.signal.aborted) return { kind: 'handled' };
    return { kind: 'reclarify', newInstruction: instruction + '\n\nUser clarification: ' + answer };
  }

  if (intent.type === 'unsupported') {
    sessionManager.updateTask(tabId, t => { t.status = 'unsupported'; t.summary = intent.explanation; });
    push(tabId, 'assistant', 'I can\'t do that safely or with available capabilities.\n\n' + intent.explanation, { kind: 'error' });
    sessionManager.setAbort(tabId, undefined);
    broadcastSessionUpdate(tabId);
    return { kind: 'handled' };
  }

  return { kind: 'continue' };
}
