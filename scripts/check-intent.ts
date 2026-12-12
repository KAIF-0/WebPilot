declare const process: any;
import { classifyIntentHeuristic, validateIntent } from '../src/agent/intent';

const cases: Array<{q:string; expected:string}> = [
  { q: 'Explain quantum computing', expected: 'general' },
  { q: 'Find the best laptops under $1000', expected: 'research' },
  { q: 'Fill this form', expected: 'action' },
  { q: 'What does this page say?', expected: 'page_read' },
  { q: 'Find internships and apply to them', expected: 'hybrid' },
];

let failed = 0;
for (const c of cases) {
  const got = validateIntent(classifyIntentHeuristic(c.q), c.q);
  const ok = got.type === c.expected;
  console.log((ok ? 'PASS' : 'FAIL') + '	' + c.expected + '	' + got.type + '	' + c.q);
  if (!ok) failed++;
}
process.exit(failed ? 1 : 0);
