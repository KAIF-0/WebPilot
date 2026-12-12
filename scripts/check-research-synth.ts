declare const process: any;
import { formatFindingsForPrompt } from '../src/agent/finding-utils';

const text = formatFindingsForPrompt([
  { id:'1', objectiveId:'price', key:'price', value:'$999', status:'verified', source:{url:'https://a.com',pageTitle:'A',evidenceText:'Price is $999',observedAt:1}, confidence:0.9, verificationNotes:['Official page'] } as any
]);
let ok = true;
console.log((text.includes('https://a.com') ? 'PASS':'FAIL') + '	includes source url');
ok = ok && text.includes('https://a.com');
console.log((text.includes('Price is $999') ? 'PASS':'FAIL') + '	includes evidence');
ok = ok && text.includes('Price is $999');
process.exit(ok?0:1);
