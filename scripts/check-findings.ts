declare const process: any;
import { verifyFindings, formatFindingsForPrompt } from '../src/agent/finding-utils';

const findings:any[] = [
  { id:'1', objectiveId:'price', key:'price', value:'$999', status:'unverified', source:{url:'https://a.com',pageTitle:'A',evidenceText:'Price is $999',observedAt:1}, confidence:0.6, verificationNotes:[] },
  { id:'2', objectiveId:'price', key:'price', value:'$999', status:'unverified', source:{url:'https://b.com',pageTitle:'B',evidenceText:'Costs $999',observedAt:2}, confidence:0.6, verificationNotes:[] },
  { id:'3', objectiveId:'battery', key:'battery', value:'10 hours', status:'unverified', source:{url:'https://a.com',pageTitle:'A',evidenceText:'10 hours',observedAt:1}, confidence:0.6, verificationNotes:[] },
  { id:'4', objectiveId:'battery', key:'battery', value:'12 hours', status:'unverified', source:{url:'https://b.com',pageTitle:'B',evidenceText:'12 hours',observedAt:2}, confidence:0.6, verificationNotes:[] },
];
const v = verifyFindings(findings);
const price = v.filter(f=>f.key==='price');
const battery = v.filter(f=>f.key==='battery');
let ok = true;
const pOk = price.every(f=>f.status==='verified');
const bOk = battery.every(f=>f.status==='contradictory');
console.log((pOk?'PASS':'FAIL') + '	corroborated price verified');
console.log((bOk?'PASS':'FAIL') + '	conflicting battery marked contradictory');
ok = ok && pOk && bOk;
const txt = formatFindingsForPrompt(findings);
ok = ok && txt.includes('Sources:')===false; // format is prompt text, not final answer
console.log((txt.includes('contradictory')?'PASS':'FAIL') + '	format includes contradiction');
ok = ok && txt.includes('contradictory');
process.exit(ok?0:1);
