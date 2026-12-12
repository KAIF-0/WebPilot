declare const process: any;
import { assertToolAllowed, isToolAllowed } from '../src/agent/tool-policy';

const mustThrow = (fn: () => void, name: string) => {
  try { fn(); console.log('FAIL	' + name + '	(no throw)'); return false; } catch { console.log('PASS	' + name); return true; }
};
const mustBool = (v: boolean, expected: boolean, name: string) => { const ok = v===expected; console.log((ok?'PASS':'FAIL')+'	'+name+'	'+v); return ok; };

let ok = true;
ok = mustThrow(() => assertToolAllowed('general_readonly','click_element'), 'general_readonly blocks click') && ok;
ok = mustThrow(() => assertToolAllowed('general_readonly','navigate_to'), 'general_readonly blocks navigate') && ok;
ok = mustThrow(() => assertToolAllowed('general_readonly','fill_field'), 'general_readonly blocks fill') && ok;
ok = mustThrow(() => assertToolAllowed('general_readonly','go_back'), 'general_readonly blocks go_back') && ok;
ok = mustBool(isToolAllowed('agent','go_back'), true, 'agent allows go_back') && ok;
ok = mustBool(isToolAllowed('general_readonly','inspect_page'), true, 'general_readonly allows inspect_page') && ok;
ok = mustBool(isToolAllowed('general_readonly','extract_links'), true, 'general_readonly allows extract_links') && ok;
process.exit(ok?0:1);
