import type { ExecutionPlan, IntentClassification, PlanStep, Strategy } from '../shared/types';
import { executionPlanSchema } from '../shared/schemas/agent';
import { capabilitiesForPlanner, hasCapability } from './capabilities';
import { completeText } from '../ai/openai-client';
import { truncate } from '../shared/utils';

function sid(n:number){ return 's' + n; }

export function buildPlan(intent: IntentClassification, taskId: string): ExecutionPlan {
  const steps: PlanStep[] = [];
  const push = (step: Omit<PlanStep,'status'>) => steps.push({ ...step, status: 'pending' });
  const cap = (name:string) => hasCapability(name) ? [name] : [];

  if (intent.type === 'general') {
    push({ id:sid(1), description:'Answer the user directly using model knowledge.', objective:'Provide a clear factual answer', kind:'synthesize', requiredTools:[], expectedResult:'User question answered', verificationCriteria:['Answer addresses the request'], dependencies:[] });
  } else if (intent.type === 'page_read') {
    push({ id:sid(1), description:'Inspect the current page content.', objective:'Understand visible page content', kind:'inspect', requiredTools:cap('inspect_page'), expectedResult:'Page snapshot captured', verificationCriteria:['Snapshot available'], dependencies:[] });
    push({ id:sid(2), description:'Scroll/read more content if needed.', objective:'Collect relevant page content', kind:'extract', requiredTools:[...cap('scroll_page'), ...cap('inspect_page')], expectedResult:'Relevant content collected', verificationCriteria:['Relevant sections reviewed'], dependencies:[sid(1)] });
    push({ id:sid(3), description:'Synthesize answer from page content only.', objective:'Answer the user question', kind:'synthesize', requiredTools:[], expectedResult:'Answer grounded in page content', verificationCriteria:['Answer cites what is visible','No page actions taken'], dependencies:[sid(2)] });
  } else if (intent.type === 'research') {
    push({ id:sid(1), description:'Understand the request and choose a smart browsing strategy.', objective:'Clarify target and best path', kind:'research', requiredTools:[...cap('inspect_page')], expectedResult:'A concrete strategy is chosen', verificationCriteria:['Next site/action is clear'], dependencies:[] });
    push({ id:sid(2), description:'Navigate/search on relevant site(s) using normal browser actions.', objective:'Reach relevant results/pages', kind:'navigate', requiredTools:[...cap('navigate_to'), ...cap('inspect_page'), ...cap('find_element'), ...cap('click_element'), ...cap('type_text'), ...cap('press_key'), ...cap('extract_links')], expectedResult:'Relevant results/page opened', verificationCriteria:['Relevant results or page visible'], dependencies:[sid(1)] });
    push({ id:sid(3), description:'Collect evidence from relevant results/pages.', objective:'Gather facts with sources', kind:'extract', requiredTools:[...cap('inspect_page'), ...cap('read_element'), ...cap('extract_links'), ...cap('scroll_page'), ...cap('save_finding'), ...cap('click_element')], expectedResult:'Evidence/findings captured', verificationCriteria:['Findings have source URLs/evidence'], dependencies:[sid(2)] });
    push({ id:sid(4), description:'Compare options and verify the best candidate(s).', objective:'Validate recommendation', kind:'verify', requiredTools:[...cap('navigate_to'), ...cap('inspect_page'), ...cap('read_element'), ...cap('click_element'), ...cap('save_finding')], expectedResult:'Best option(s) supported by evidence', verificationCriteria:['Recommendation justified or uncertainty noted'], dependencies:[sid(3)] });
    push({ id:sid(5), description:'Return the answer (and open best option if requested).', objective:'Satisfy user request', kind:'synthesize', requiredTools:[...cap('navigate_to'), ...cap('click_element')], expectedResult:'Clear answer with sources/links', verificationCriteria:['Answers original request directly'], dependencies:[sid(3), sid(4)] });
  } else if (intent.type === 'action') {
    push({ id:sid(1), description:'Inspect current page and locate relevant controls.', objective:'Understand page state and targets', kind:'inspect', requiredTools:cap('inspect_page'), expectedResult:'Relevant elements identified', verificationCriteria:['Targets identified or missing info noted'], dependencies:[] });
    push({ id:sid(2), description:'Collect missing required information from user if needed.', objective:'Have all required inputs', kind:'ask_user', requiredTools:cap('request_user_input'), expectedResult:'Required info available', verificationCriteria:['No ambiguous required fields'], dependencies:[sid(1)] });
    push({ id:sid(3), description:'Execute required page actions step by step.', objective:'Complete requested actions', kind:'act', requiredTools:[...cap('click_element'), ...cap('fill_field'), ...cap('type_text'), ...cap('select_option')], expectedResult:'Actions performed', verificationCriteria:['Each action verified'], dependencies:[sid(2)] });
    push({ id:sid(4), description:'Verify final outcome and report.', objective:'Confirm completion', kind:'verify', requiredTools:[...cap('inspect_page'), ...cap('wait_for_condition')], expectedResult:'Outcome verified', verificationCriteria:['Success criteria met'], dependencies:[sid(3)] });
  } else if (intent.type === 'hybrid') {
    push({ id:sid(1), description:'Research and collect required information.', objective:'Gather verified evidence', kind:'research', requiredTools:[...cap('navigate_to'), ...cap('inspect_page'), ...cap('extract_links')], expectedResult:'Research findings collected', verificationCriteria:['Findings have sources'], dependencies:[] });
    push({ id:sid(2), description:'Evaluate findings against user goal and choose action target.', objective:'Select justified action', kind:'verify', requiredTools:[], expectedResult:'Action target selected', verificationCriteria:['Selection supported by evidence'], dependencies:[sid(1)] });
    push({ id:sid(3), description:'Ask user for missing info/approval before consequential actions.', objective:'Get required confirmation', kind:'ask_user', requiredTools:cap('request_user_input'), expectedResult:'User confirmed', verificationCriteria:['Required approvals obtained'], dependencies:[sid(2)] });
    push({ id:sid(4), description:'Execute approved actions and verify results.', objective:'Complete action objective', kind:'act', requiredTools:[...cap('click_element'), ...cap('fill_field'), ...cap('navigate_to')], expectedResult:'Actions completed', verificationCriteria:['Actions verified'], dependencies:[sid(3)] });
    push({ id:sid(5), description:'Report research findings and action outcomes separately.', objective:'Clear final report', kind:'synthesize', requiredTools:[], expectedResult:'User receives findings + actions', verificationCriteria:['Both parts reported'], dependencies:[sid(4)] });
  } else {
    push({ id:sid(1), description:'Ask clarification or explain limitation.', objective:'Avoid unsafe guessing', kind:'ask_user', requiredTools:cap('request_user_input'), expectedResult:'User clarified or informed', verificationCriteria:['No unsafe assumption made'], dependencies:[] });
  }

  const alternatives: Strategy[] = intent.type === 'research' || intent.type === 'hybrid'
    ? [
        { id: 'alt-search-query', name: 'Try different query', description: 'Use a different search query or source if results are irrelevant.' },
        { id: 'alt-official-source', name: 'Prefer official source', description: 'Open official domain/docs instead of third-party aggregators.' },
      ]
    : intent.type === 'action'
      ? [{ id: 'alt-reinspect', name: 'Reinspect and retry', description: 'Reinspect page and locate an alternative element/path.' }]
      : [];

  const plan: ExecutionPlan = {
    taskId,
    intent,
    goal: intent.objectives[0] || intent.originalRequest,
    successCriteria: defaultSuccessCriteria(intent),
    assumptions: [],
    steps,
    alternativeStrategies: alternatives,
    requiredCapabilities: Array.from(new Set(steps.flatMap(s => s.requiredTools))).filter(Boolean),
    risks: defaultRisks(intent),
    estimatedComplexity: intent.type === 'hybrid' ? 'high' : intent.type === 'research' ? 'medium' : 'low',
  };
  return executionPlanSchema.parse(plan);
}

function defaultSuccessCriteria(intent: IntentClassification): string[] {
  switch (intent.type) {
    case 'research': return ['Original question answered', 'Findings include source evidence', 'Uncertainty/contradictions reported'];
    case 'action': return ['Requested actions completed', 'Each meaningful action verified', 'No unauthorized consequential action taken'];
    case 'hybrid': return ['Research findings are evidence-backed', 'Requested actions completed and verified', 'Research and actions reported separately'];
    case 'page_read': return ['Answer grounded in current page content', 'No page state-changing actions performed'];
    case 'general': return ['Question answered clearly and factually'];
    case 'clarification_required': return ['User receives a focused clarification question'];
    case 'unsupported': return ['User receives a clear limitation explanation'];
  }
}
function defaultRisks(intent: IntentClassification): string[] {
  const common = ['Page/content may change', 'Model output may be invalid'];
  if (intent.type === 'research' || intent.type === 'hybrid') common.push('Sources may be outdated or contradictory');
  if (intent.type === 'action' || intent.type === 'hybrid') common.push('DOM refs may become stale', 'Action may require user approval');
  return common;
}

export function validatePlanCapabilities(plan: ExecutionPlan): { ok: boolean; missing: string[] } {
  const missing = plan.requiredCapabilities.filter(c => !hasCapability(c));
  return { ok: missing.length === 0, missing };
}

export function plannerCapabilitySummary() {
  return capabilitiesForPlanner().map(c => '- ' + c.name + ' (' + c.category + '): ' + c.description).join('\n');
}


export async function buildPlanWithModel(opts: { provider: any; intent: IntentClassification; taskId: string; signal?: AbortSignal }): Promise<ExecutionPlan> {
  const fallback = buildPlan(opts.intent, opts.taskId);
  const p = opts.provider;
  if (!p?.model || !p?.apiKey || !p?.baseURL) return fallback;
  const prompt = [
    'Create an initial browser-agent execution plan. Return ONLY JSON matching this shape:',
    '{"taskId":"...","intent":<intent object>,"goal":"...","successCriteria":["..."],"assumptions":["..."],"steps":[{"id":"s1","description":"...","objective":"...","kind":"inspect|navigate|extract|verify|synthesize|act|ask_user|research","requiredTools":["inspect_page"],"expectedResult":"...","verificationCriteria":["..."],"dependencies":[],"status":"pending"}],"alternativeStrategies":[{"id":"a1","name":"...","description":"..."}],"requiredCapabilities":["inspect_page"],"risks":["..."],"estimatedComplexity":"low|medium|high"}',
    'Rules:',
    '- Plan must achieve the user goal adaptively, not a rigid website script.',
    '- 3-7 steps. Each step should be outcome-oriented.',
    '- Use only available tools: get_page_info,inspect_page,find_element,read_element,extract_links,scroll_page,scroll_to_element,wait_for_condition,click_element,fill_field,type_text,select_option,set_checkbox,select_radio,hover_element,press_key,navigate_to,go_back,save_finding,request_user_input.',
    '- For research: include observe/navigate/search, collect evidence with save_finding, verify/synthesize. Do not hardcode "type full user instruction into Google".',
    '- For page_read: read-only steps only.',
    '- For action: inspect, get missing info, act, verify. Ask before consequential final actions.',
    '- For hybrid: research first, then ask/act, then report separately.',
    '- Keep successCriteria concrete.'
  ].join('\n');
  const user = 'Intent JSON:\n' + JSON.stringify(opts.intent) + '\n\nUser goal:\n' + opts.intent.originalRequest;
  try {
    const res = await completeText({ provider: p, messages: [{role:'system', content: prompt}, {role:'user', content: user}], maxTokens: 1200, signal: opts.signal });
    const m = String(res.text || '').match(/{[\s\S]*}/);
    if (!m) return fallback;
    const obj = JSON.parse(m[0]);
    obj.taskId = opts.taskId;
    obj.intent = opts.intent;
    obj.goal = obj.goal || opts.intent.objectives?.[0] || opts.intent.originalRequest;
    obj.successCriteria = Array.isArray(obj.successCriteria) && obj.successCriteria.length ? obj.successCriteria : fallback.successCriteria;
    obj.assumptions = Array.isArray(obj.assumptions) ? obj.assumptions : [];
    obj.alternativeStrategies = Array.isArray(obj.alternativeStrategies) ? obj.alternativeStrategies : fallback.alternativeStrategies;
    obj.risks = Array.isArray(obj.risks) ? obj.risks : fallback.risks;
    obj.estimatedComplexity = obj.estimatedComplexity || fallback.estimatedComplexity;
    if (!Array.isArray(obj.steps) || obj.steps.length < 2) return fallback;
    obj.steps = obj.steps.slice(0,8).map((st:any,i:number)=>({
      id: String(st.id || ('s'+(i+1))),
      description: String(st.description || 'Step').slice(0,500),
      objective: String(st.objective || st.description || 'Objective').slice(0,300),
      kind: st.kind,
      requiredTools: Array.isArray(st.requiredTools) ? st.requiredTools.map(String).filter(Boolean) : [],
      expectedResult: String(st.expectedResult || 'Progress').slice(0,400),
      verificationCriteria: Array.isArray(st.verificationCriteria) ? st.verificationCriteria.map(String).slice(0,6) : [],
      dependencies: Array.isArray(st.dependencies) ? st.dependencies.map(String) : [],
      status: 'pending'
    }));
    const caps = new Set<string>(Array.isArray(obj.requiredCapabilities) ? obj.requiredCapabilities.map(String) : []);
    for (const st of obj.steps) for (const t of st.requiredTools) caps.add(String(t));
    obj.requiredCapabilities = Array.from(caps).filter(Boolean);
    // page_read safety: strip mutating tools
    if (opts.intent.type === 'page_read') {
      const ro = new Set(['get_page_info','inspect_page','find_element','read_element','extract_links','scroll_page','scroll_to_element','wait_for_condition','request_user_input']);
      obj.steps = obj.steps.map((st:any)=> ({...st, requiredTools: (st.requiredTools||[]).filter((t:string)=>ro.has(t))}));
      obj.requiredCapabilities = obj.requiredCapabilities.filter((t:string)=>ro.has(t));
    }
    const parsed = executionPlanSchema.safeParse(obj);
    return parsed.success ? parsed.data : fallback;
  } catch {
    return fallback;
  }
}
