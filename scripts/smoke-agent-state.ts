declare const process: any;
import { classifyIntentHeuristic, validateIntent } from '../src/agent/intent';
import { buildPlan } from '../src/agent/planner';
import { verifyFindings } from '../src/agent/finding-utils';

const intent = validateIntent(classifyIntentHeuristic('Find internships and apply to them'), 'Find internships and apply to them');
const plan = buildPlan(intent, 't1');
const findings = verifyFindings([
  { id:'1', objectiveId:'role', key:'role', value:'Frontend Intern', status:'unverified', source:{url:'https://x.com',pageTitle:'X',evidenceText:'Frontend Intern',observedAt:1}, confidence:0.5, verificationNotes:[] } as any,
  { id:'2', objectiveId:'role', key:'role', value:'Frontend Intern', status:'unverified', source:{url:'https://y.com',pageTitle:'Y',evidenceText:'Frontend Intern',observedAt:2}, confidence:0.5, verificationNotes:[] } as any,
]);
let ok = true;
console.log(((intent.type==='hybrid')?'PASS':'FAIL') + '	hybrid intent');
ok = ok && intent.type==='hybrid';
console.log(((plan.steps.length>=3)?'PASS':'FAIL') + '	plan has steps');
ok = ok && plan.steps.length>=3;
console.log(((findings.every(f=>f.status==='verified'))?'PASS':'FAIL') + '	corroboration verified');
ok = ok && findings.every(f=>f.status==='verified');
process.exit(ok?0:1);
