import type { IntentClassification, ExecutionPlan } from '../shared/types';
import { truncate } from '../shared/utils';
import { buildSystemPrompt } from './prompt';
import { formatFindingsForPrompt } from './finding-utils';

export type TurnMessage = { role: 'system' | 'user' | 'assistant' | 'tool'; content: string; tool_call_id?: string; tool_calls?: any[]; name?: string };

export function buildInitialMessages(args: {
  intent: IntentClassification;
  plan: ExecutionPlan;
  instruction: string;
  recentConversation: Array<{ role: string; content: string }>;
  previousTask?: any;
}): TurnMessage[] {
  const { intent, plan, instruction, recentConversation, previousTask } = args;
  const messages: TurnMessage[] = [
    { role: 'system', content: buildSystemPrompt(intent, plan) },
  ];
  const recent = recentConversation.filter(m => (m.role === 'user' || m.role === 'assistant') && m.content !== instruction).slice(-10);
  const prior = recent.slice(0, -2).map(m => ({ role: m.role as 'user' | 'assistant', content: truncate(m.content, 900) }));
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
      '\n\nExecution plan:\n' + plan.steps.map((s, i) => (i + 1) + '. ' + s.description + ' [tools: ' + (s.requiredTools.join(',') || 'none') + ']').join('\n')
  });

  return messages;
}
