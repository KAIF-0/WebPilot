import type { AgentTaskState, ExecutionPlan, IntentClassification } from '../shared/types';
import { completeText } from '../ai/openai-client';
import { executionPlanSchema } from '../shared/schemas/agent';
import { buildPlan } from './planner';
import { truncate } from '../shared/utils';

export async function replanWithModel(opts: {
  provider: any;
  state: AgentTaskState;
  reason: string;
  signal?: AbortSignal;
}): Promise<ExecutionPlan | null> {
  const { provider, state, reason } = opts;
  if (!provider?.model || !provider?.apiKey || !provider?.baseURL) return null;
  const old = state.currentPlan;
  const intent = state.intent as IntentClassification | undefined;
  if (!old || !intent) return null;
  const prompt = [
    'You are replanning a browser-agent task. Return ONLY JSON for an ExecutionPlan object.',
    'Schema keys: taskId,intent,goal,successCriteria,assumptions,steps,alternativeStrategies,requiredCapabilities,risks,estimatedComplexity.',
    'Each step: id,description,objective,kind,requiredTools,expectedResult,verificationCriteria,dependencies,status.',
    'Rules:',
    '- Preserve the original goal and intent.',
    '- Do NOT repeat completed work; include remaining work only, but keep dependencies coherent.',
    '- Use a different strategy based on failure reason.',
    '- Keep plan short (3-8 steps). Use only available tool names: get_page_info,inspect_page,find_element,read_element,extract_links,scroll_page,scroll_to_element,wait_for_condition,click_element,fill_field,type_text,select_option,set_checkbox,select_radio,hover_element,press_key,navigate_to,go_back,save_finding,request_user_input.',
    '- status should be pending for new steps.'
  ].join('\n');
  const user = [
    'Goal: ' + state.originalRequest,
    'Intent: ' + intent.type,
    'Failure/replan reason: ' + reason,
    'Completed steps: ' + (old.steps.filter(s=>s.status==='completed').map(s=>s.description).join(' | ') || 'none'),
    'Failed steps: ' + (old.steps.filter(s=>s.status==='failed').map(s=>s.description).join(' | ') || 'none'),
    'Last observation: ' + truncate(state.lastObservation || '', 500),
    'Failed strategies: ' + (state.failedStrategies || []).slice(-6).join(' | '),
    'Visited URLs: ' + (state.visitedPages || []).slice(-6).map(p=>p.url).join(' | '),
    'Current plan JSON: ' + truncate(JSON.stringify(old), 4000)
  ].join('\n');
  try {
    const res = await completeText({ provider, messages: [{ role:'system', content: prompt }, { role:'user', content: user }], maxTokens: 1200, signal: opts.signal });
    const m = String(res.text || '').match(/{[sS]*}/);
    if (!m) return null;
    const obj = JSON.parse(m[0]);
    obj.taskId = state.taskId;
    obj.intent = intent;
    obj.goal = obj.goal || old.goal || state.originalRequest;
    obj.successCriteria = Array.isArray(obj.successCriteria) && obj.successCriteria.length ? obj.successCriteria : old.successCriteria;
    obj.assumptions = Array.isArray(obj.assumptions) ? obj.assumptions : [];
    obj.alternativeStrategies = Array.isArray(obj.alternativeStrategies) ? obj.alternativeStrategies : old.alternativeStrategies || [];
    obj.risks = Array.isArray(obj.risks) ? obj.risks : old.risks || [];
    obj.requiredCapabilities = Array.isArray(obj.requiredCapabilities) ? obj.requiredCapabilities : [];
    obj.estimatedComplexity = obj.estimatedComplexity || old.estimatedComplexity || 'medium';
    if (!Array.isArray(obj.steps) || !obj.steps.length) return null;
    obj.steps = obj.steps.map((s:any, i:number) => ({
      id: String(s.id || ('rs' + (i+1))),
      description: String(s.description || 'Step'),
      objective: String(s.objective || s.description || 'Objective'),
      kind: s.kind,
      requiredTools: Array.isArray(s.requiredTools) ? s.requiredTools.map(String) : [],
      expectedResult: String(s.expectedResult || 'Progress made'),
      verificationCriteria: Array.isArray(s.verificationCriteria) ? s.verificationCriteria.map(String) : [],
      dependencies: Array.isArray(s.dependencies) ? s.dependencies.map(String) : [],
      status: 'pending'
    }));
    // ensure requiredCapabilities includes tools
    const caps = new Set<string>(obj.requiredCapabilities.map(String));
    for (const st of obj.steps) for (const t of st.requiredTools) caps.add(String(t));
    obj.requiredCapabilities = Array.from(caps);
    const parsed = executionPlanSchema.safeParse(obj);
    if (parsed.success) return parsed.data;
    return null;
  } catch {
    return buildPlan(intent, state.taskId);
  }
}
