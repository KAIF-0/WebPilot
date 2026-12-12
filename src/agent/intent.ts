import { z } from 'zod';
import type { IntentClassification } from '../shared/types';
import type { IntentClassificationParsed } from '../shared/schemas/agent';
import { intentClassificationSchema } from '../shared/schemas/agent';
import { completeText } from '../ai/openai-client';
import type { ProviderSettings } from '../shared/types';

const ACTION_WORDS = /(\b(click|press|tap|fill|type|enter|select|choose|submit|send|upload|download|login|log in|sign in|sign up|register|apply|buy|purchase|checkout|book|schedule|post|publish|delete|remove|add to cart|play|pause|next|open|visit|navigate to|go to|go back|scroll)\b)/i;
const RESEARCH_WORDS = /(\b(find|search|look up|lookup|research|compare|best|top|recommend|recommendation|alternatives|alternative|pricing|price|cost|review|reviews|who is|what are|list|which companies|which tools|options|near me)\b)/i;
const PAGE_READ_WORDS = /(\b(summarize|summary|what does this page|on this page|this page|this article|this website|extract from this page|read this page|what's on this page|contact info on this page)\b)/i;
const GENERAL_WORDS = /(\b(explain|what is|what's|define|difference between|how does|why does|meaning of|teach me)\b)/i;
const AMBIGUOUS = /^(find (info|information) about|tell me about|learn about)\b/i;

function clamp01(n: number) { return Math.max(0, Math.min(1, n)); }

export function classifyIntentHeuristic(request: string, context?: string): IntentClassification {
  const r = request.trim();
  const lower = r.toLowerCase();
  const hasContext = !!(context && context.trim().length > 0);
  const isDeicticFollowUp = hasContext && /\b(it|that|this|those|them|one|ones|first|second|third|last|previous|above|same|there|here|result|link|option|video|playlist|site|page)\b/i.test(lower) && r.split(/\s+/).length <= 16;
  const hasAction = ACTION_WORDS.test(lower);
  const hasResearch = RESEARCH_WORDS.test(lower);
  const hasPageRead = PAGE_READ_WORDS.test(lower) || (/\b(this|current)\b/.test(lower) && /\b(page|site|website|article)\b/.test(lower) && /\b(summarize|read|extract|what|tell)\b/.test(lower));
  const hasGeneral = GENERAL_WORDS.test(lower);
  const wantsActionOnPage = hasAction && (/\b(this|current|page|form|button|field|here|website|site)\b/.test(lower) || !hasResearch);
  const hybrid = (hasResearch && hasAction) || (/\b(find|research|compare).+\b(and|then)\b.+\b(apply|fill|submit|buy|book|create|add|send|email|contact)\b/i.test(r));

  if (!r) return base('clarification_required', r, [], false, false, false, true, 'Empty request.', 1);
  if (isDeicticFollowUp && !hasGeneral) {
    if (hasResearch && hasAction) return base('hybrid', r, extractObjectives(r), true, true, true, maybeNeedsUserInput(r), 'Follow-up request with prior context; contains research + action.', 0.82);
    if (hasAction || /\b(open|click|play|go|visit|select|choose|press|submit|continue|resume|show)\b/i.test(lower)) {
      return base('action', r, extractObjectives(r), true, true, false, maybeNeedsUserInput(r), 'Follow-up action request resolved using recent session context.', 0.8);
    }
    if (/\b(summarize|summary|read|explain|what does|what is|tell me about)\b/i.test(lower) && /\b(this|it|that|page|here)\b/i.test(lower)) {
      return base('page_read', r, [r], true, false, false, false, 'Follow-up page-read request resolved using recent session context.', 0.76);
    }
    if (hasResearch) return base('research', r, [r], true, false, true, false, 'Follow-up research request resolved using recent session context.', 0.76);
    return base('action', r, [r], true, true, false, false, 'Short follow-up request likely refers to prior context; treating as browser action.', 0.7);
  }
  if (hybrid) return base('hybrid', r, extractObjectives(r), true, true, true, maybeNeedsUserInput(r), 'Request contains both research and action objectives.', 0.86);
  if (AMBIGUOUS.test(r) && !hasAction && !hasPageRead) return base('research', r, [r], true, false, true, false, 'Request asks to find information; defaulting to research (no action requested).', 0.72);
  if (hasPageRead && !hasAction && !hasResearch) return base('page_read', r, [r], true, false, false, false, 'Request is about reading/summarizing current page content.', 0.9);
  if (hasAction && !hasResearch) return base('action', r, extractObjectives(r), true, true, false, maybeNeedsUserInput(r), 'Request asks to perform browser/page actions.', 0.88);
  if (hasResearch && !wantsActionOnPage) return base('research', r, [r], true, false, true, false, 'Request asks for information/research; no page interaction requested.', 0.87);
  if (hasResearch && wantsActionOnPage) return base('action', r, extractObjectives(r), true, true, false, maybeNeedsUserInput(r), 'Request asks to search/interact on a website.', 0.74);
  if (hasGeneral && !hasAction && !hasResearch) return base('general', r, [r], false, false, false, false, 'General knowledge/question; no browser needed.', 0.84);
  if (r.split(/\s+/).length <= 3) return base('clarification_required', r, [], false, false, false, true, 'Request is too vague to classify safely.', 0.45);
  return base('general', r, [r], false, false, false, false, 'No explicit browser action or research workflow detected; treating as general question.', 0.55);
}

function maybeNeedsUserInput(r: string): boolean {
  return /\b(fill|apply|submit|login|sign in|checkout|buy|book|send|upload|register|form)\b/i.test(r);
}
function extractObjectives(r: string): string[] {
  const parts = r.split(/\b(?:and then|then|and|;|\n)\b/i).map(s => s.trim()).filter(s => s.length > 3);
  return (parts.length ? parts : [r.trim()]).slice(0, 8);
}
function base(type: IntentClassificationParsed['type'], originalRequest: string, objectives: string[], requiresBrowser: boolean, requiresPageInteraction: boolean, requiresExternalResearch: boolean, requiresUserInput: boolean, explanation: string, confidence: number): IntentClassification {
  return { type, originalRequest, objectives, requiresBrowser, requiresPageInteraction, requiresExternalResearch, requiresUserInput, explanation, confidence: clamp01(confidence) };
}

export async function classifyIntent(request: string, provider?: ProviderSettings, context?: string): Promise<IntentClassification> {
  const heuristic = classifyIntentHeuristic(request, context);
  if (heuristic.confidence >= 0.78 || !provider?.model || !provider?.apiKey || !provider?.baseURL) return validateIntent(heuristic, request);
  try {
    const prompt = [
      'Classify the user request for a browser agent. Return ONLY JSON with keys:',
      '{"type":"research|action|hybrid|page_read|general|clarification_required|unsupported","originalRequest":"...","objectives":["..."],"requiresBrowser":true,"requiresPageInteraction":false,"requiresExternalResearch":true,"requiresUserInput":false,"explanation":"...","confidence":0.0}',
      'Rules: research=find/compare/info answer in chat; action=interact with current page/site; hybrid=research then action; page_read=read/summarize current page only; general=no browser; clarification_required=ambiguous; unsupported=impossible/unsafe.',
      'Do not turn research into action. Be conservative.',
      'Important: if the request is a short follow-up (e.g. "open it", "click the first one") and recent context makes the target clear, classify based on that context instead of clarification_required.'
    ].join('\n');
    const user = context ? ('Recent context:\n' + context.slice(0, 2000) + '\n\nCurrent request:\n' + request) : request;
    const res = await completeText({ provider, messages: [{ role: 'system', content: prompt }, { role: 'user', content: user }], maxTokens: 400 });
    const json = extractJson(res.text);
    if (!json) return validateIntent(heuristic, request);
    const parsed = intentClassificationSchema.safeParse(json);
    if (!parsed.success) return validateIntent(heuristic, request);
    return validateIntent(parsed.data, request, heuristic);
  } catch {
    return validateIntent(heuristic, request);
  }
}

function extractJson(text: string): any | null {
  const m = String(text || '').match(/\{[\s\S]*\}/);
  if (!m) return null;
  try { return JSON.parse(m[0]); } catch { return null; }
}

export function validateIntent(intent: IntentClassification, request: string, fallback?: IntentClassification): IntentClassification {
  const parsed = intentClassificationSchema.safeParse({ ...intent, originalRequest: request });
  const baseIntent = parsed.success ? parsed.data : (fallback || classifyIntentHeuristic(request));
  const lower = request.toLowerCase();
  const explicitAction = ACTION_WORDS.test(lower);
  const explicitResearch = RESEARCH_WORDS.test(lower);
  let out: IntentClassification = { ...baseIntent, originalRequest: request };

  if (out.type === 'action' && !explicitAction && explicitResearch) {
    out = { ...out, type: 'research', requiresPageInteraction: false, requiresExternalResearch: true, explanation: 'Guardrail: no explicit page action requested; treated as research.' };
  }
  if (out.type === 'hybrid' && !(explicitAction && explicitResearch)) {
    out = { ...out, type: explicitAction ? 'action' : (explicitResearch ? 'research' : 'clarification_required') };
  }
  if (out.type === 'page_read' && explicitAction) {
    out = { ...out, type: 'action', requiresPageInteraction: true, requiresBrowser: true, explanation: 'Request includes an explicit action; not read-only.' };
  }
  if (out.confidence < 0.45 && out.type !== 'general') {
    out = { ...out, type: 'clarification_required', requiresUserInput: true, explanation: out.explanation || 'Low confidence classification.' };
  }
  if (out.type === 'general') { out.requiresBrowser = false; out.requiresPageInteraction = false; out.requiresExternalResearch = false; }
  if (out.type === 'page_read') { out.requiresBrowser = true; out.requiresPageInteraction = false; }
  if (out.type === 'research') { out.requiresBrowser = true; out.requiresPageInteraction = false; out.requiresExternalResearch = true; }
  if (out.type === 'action') { out.requiresBrowser = true; out.requiresPageInteraction = true; }
  if (out.type === 'hybrid') { out.requiresBrowser = true; out.requiresPageInteraction = true; out.requiresExternalResearch = true; }
  if (!out.objectives?.length) out.objectives = [request.trim()].filter(Boolean);
  return intentClassificationSchema.parse(out);
}
