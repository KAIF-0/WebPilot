import { createJiti } from 'file:///C:/Users/kaif8/OneDrive/Desktop/Webpilot/node_modules/jiti/lib/jiti.mjs';
const jiti = createJiti(import.meta.url);
const intent = await jiti.import('file:///C:/Users/kaif8/OneDrive/Desktop/Webpilot/src/agent/intent.ts');
const de = await jiti.import('file:///C:/Users/kaif8/OneDrive/Desktop/Webpilot/src/agent/decision-engine.ts');
const fu = await jiti.import('file:///C:/Users/kaif8/OneDrive/Desktop/Webpilot/src/agent/finding-utils.ts');
const rec = await jiti.import('file:///C:/Users/kaif8/OneDrive/Desktop/Webpilot/src/agent/recovery.ts');
const ev = await jiti.import('file:///C:/Users/kaif8/OneDrive/Desktop/Webpilot/src/agent/evaluator.ts');

function ok(name, cond) { if (!cond) throw new Error('FAIL: ' + name); console.log('ok - ' + name); }

ok('research intent', ['research','hybrid'].includes(intent.classifyIntentHeuristic('open youtube and search best playlist').type));
ok('page read intent', intent.classifyIntentHeuristic('summarize this page').type === 'page_read');
ok('general intent', intent.classifyIntentHeuristic('what is dns').type === 'general');
ok('inspect forced after nav tool', de.shouldForceInspectAfterNav('click_element') === true);
ok('inspect not forced for inspect_page', de.shouldForceInspectAfterNav('inspect_page') === false);
ok('pasted full instruction blocked', de.isPastingFullInstructionIntoSearch('fill_field', {value:'open youtube and search best system design playlist and open first video'}, 'open youtube and search best system design playlist and open first video') === true);
ok('short query allowed', de.isPastingFullInstructionIntoSearch('fill_field', {value:'system design playlist'}, 'open youtube and search best system design playlist and open first video') === false);
ok('recovery hint has url', de.buildRecoveryHint('https://youtube.com').includes('youtube.com'));
ok('suggests youtube for youtube request', rec.suggestAlternativeSource('open youtube and search system design playlist', 'https://www.google.com/search?q=x').navigateTo === 'https://www.youtube.com');
ok('suggests github for github request', rec.suggestAlternativeSource('find repo on github', 'https://www.google.com').navigateTo === 'https://github.com');
ok('blocks empty research', ev.canCompleteResearch({findingsCount:0,visitedPages:1,actionsUsed:2,summary:'short'}).ok === false);
ok('blocks no findings but actions', ev.canCompleteResearch({findingsCount:0,visitedPages:3,actionsUsed:5,summary:'long enough summary text here'}).ok === false);
ok('allows evidenced research', ev.canCompleteResearch({findingsCount:2,visitedPages:2,actionsUsed:6,summary:'long enough summary text here'}).ok === true);

const findings = [
  { id:'1', key:'price', value:'', source:{url:'https://a.com'}, status:'unverified', verificationNotes:[] },
  { id:'2', key:'price', value:'', source:{url:'https://b.com'}, status:'unverified', verificationNotes:[] },
];
const v = fu.verifyFindings(findings);
ok('corroboration marks verified', v.every(f=>f.status === 'verified'));
console.log('ALL OK');
