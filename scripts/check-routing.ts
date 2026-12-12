declare const process: any;
import { classifyIntentHeuristic, validateIntent } from '../src/agent/intent';
import { buildPlan } from '../src/agent/planner';
import { isToolAllowed } from '../src/agent/tool-policy';

function routeAllows(intentType: string, tool: string): boolean {
  // Mirrors orchestrator logic
  if (tool === 'save_finding') return intentType === 'research' || intentType === 'hybrid';
  if (intentType === 'general') return false;
  if (intentType === 'page_read') return ['inspect_page','get_page_info','extract_links','read_element','find_element','wait_for_condition','scroll_page','scroll_to_element','done','request_user_input'].includes(tool);
  if (!isToolAllowed('agent', tool)) return false;
  if (intentType === 'action') return tool !== 'save_finding';
  if (intentType === 'research' || intentType === 'hybrid') return true;
  return false;
}

const cases = [
  { q: 'Explain quantum computing', type: 'general', mustAllow: [] as string[], mustNotAllow: ['inspect_page','click_element'] },
  { q: 'Find the best laptops under $1000', type: 'research', mustAllow: ['inspect_page','save_finding','navigate_to','go_back','click_element','type_text','press_key'], mustNotAllow: [] as string[] },
  { q: 'Fill this form', type: 'action', mustAllow: ['inspect_page','fill_field','click_element'], mustNotAllow: ['save_finding'] },
  { q: 'What does this page say?', type: 'page_read', mustAllow: ['inspect_page','read_element'], mustNotAllow: ['click_element','navigate_to','fill_field','go_back'] },
  { q: 'Find internships and apply to them', type: 'hybrid', mustAllow: ['inspect_page','save_finding','click_element'], mustNotAllow: [] as string[] },
];

let ok = true;
for (const c of cases) {
  const intent = validateIntent(classifyIntentHeuristic(c.q), c.q);
  const plan = buildPlan(intent, 'task1');
  const passType = intent.type === c.type;
  console.log((passType?'PASS':'FAIL') + '	intent	' + c.q + '	' + intent.type);
  ok = ok && passType;
  for (const t of c.mustAllow) { const p = routeAllows(c.type, t); console.log((p?'PASS':'FAIL') + '	allow	' + c.type + '	' + t); ok = ok && p; }
  for (const t of c.mustNotAllow) { const p = !routeAllows(c.type, t); console.log((p?'PASS':'FAIL') + '	deny	' + c.type + '	' + t); ok = ok && p; }
  if (c.type === 'general') { const p = !intent.requiresBrowser; console.log((p?'PASS':'FAIL')+'	route	general-no-browser'); ok = ok && p; }
  if (c.type === 'page_read') { const p = !intent.requiresPageInteraction; console.log((p?'PASS':'FAIL')+'	route	page_read-readonly'); ok = ok && p; }
  if (c.type === 'research') { const p = intent.requiresExternalResearch && !intent.requiresPageInteraction; console.log((p?'PASS':'FAIL')+'	route	research-no-mutation'); ok = ok && p; }
  if (c.type === 'action') { const p = intent.requiresPageInteraction; console.log((p?'PASS':'FAIL')+'	route	action-allows-interaction'); ok = ok && p; }
  if (c.type === 'hybrid') { const p = intent.requiresExternalResearch && intent.requiresPageInteraction; console.log((p?'PASS':'FAIL')+'	route	hybrid-both'); ok = ok && p; }
  console.log('INFO	plan_steps	' + c.type + '	' + plan.steps.length);
}
process.exit(ok?0:1);
