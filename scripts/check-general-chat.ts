declare const process: any;
import fs from 'fs';

const s = fs.readFileSync('src/agent/general-chat.ts', 'utf8');
const checks: [string, boolean][] = [
  ['imports assertToolAllowed', s.includes("assertToolAllowed")],
  ['imports dispatchPageTool', s.includes('dispatchPageTool')],
  ['uses readOnlyPageTool', s.includes('readOnlyPageTool')],
  ['blocks mutating in prompt', s.includes('MUST NOT click, fill forms, type, submit, navigate')],
  ['no click tool name in dispatch', !s.includes("'click_element'")],
  ['no fill tool name in dispatch', !s.includes("'fill_field'")],
  ['no navigate tool name in dispatch', !s.includes("'navigate_to'")],
  ['uses general_readonly mode', s.includes("assertToolAllowed('general_readonly'")],
];
let ok = true;
for (const [name, pass] of checks) { console.log((pass?'PASS':'FAIL') + '	' + name); ok = ok && pass; }
process.exit(ok?0:1);
