import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createJiti } from 'jiti';

const root = process.cwd();
const jiti = createJiti(pathToFileURL(path.join(root, 'tests/')).href);
const intent = await jiti.import(path.join(root, 'src/agent/intent.ts'));
const de = await jiti.import(path.join(root, 'src/agent/decision-engine.ts'));
const fu = await jiti.import(path.join(root, 'src/agent/finding-utils.ts'));
const rec = await jiti.import(path.join(root, 'src/agent/recovery.ts'));
const ev = await jiti.import(path.join(root, 'src/agent/evaluator.ts'));
const cmp = await jiti.import(path.join(root, 'src/agent/completion.ts'));
const rm = await jiti.import(path.join(root, 'src/agent/research-monitor.ts'));
const tc = await jiti.import(path.join(root, 'src/agent/turn-context.ts'));
const safety = await jiti.import(path.join(root, 'src/agent/safety.ts'));
const policy = await jiti.import(path.join(root, 'src/agent/tool-policy.ts'));

const mkIntent = (type) => ({ type, originalRequest:'x', objectives:['x'], requiresBrowser:type!=='general', requiresPageInteraction:false, requiresExternalResearch:false, requiresUserInput:false, explanation:'', confidence:0.9 });

test('intent classification basics', () => {
  assert.ok(['research','hybrid'].includes(intent.classifyIntentHeuristic('open youtube and search best playlist').type));
  assert.equal(intent.classifyIntentHeuristic('summarize this page').type, 'page_read');
  assert.equal(intent.classifyIntentHeuristic('what is dns').type, 'general');
});

test('decision guards', () => {
  assert.equal(de.shouldForceInspectAfterNav('click_element'), true);
  assert.equal(de.shouldForceInspectAfterNav('inspect_page'), false);
  assert.equal(de.isResearchEvidenceSufficient(0,1,2), false);
  assert.equal(de.isResearchEvidenceSufficient(1,0,0), true);
  assert.equal(de.isPastingFullInstructionIntoSearch('fill_field', {value:'open youtube and search best system design playlist and open first video'}, 'open youtube and search best system design playlist and open first video'), true);
  assert.equal(de.isPastingFullInstructionIntoSearch('fill_field', {value:'system design playlist'}, 'open youtube and search best system design playlist and open first video'), false);
});

test('recovery suggests direct source', () => {
  assert.equal(rec.suggestAlternativeSource('open youtube and search system design playlist', 'https://www.google.com/search?q=x').navigateTo, 'https://www.youtube.com');
});

test('evaluator relevance and pending-verification gate', () => {
  assert.equal(ev.looksRelevantToRequest('system design playlist', 'System Design Course', 'https://youtube.com/x', 'system design playlist basics'), true);
  assert.equal(ev.looksRelevantToRequest('best pizza in rome', 'Weather today', 'https://weather.com', 'sunny with a chance of rain'), false);
  const blocked = ev.canCompleteResearch({ findingsCount: 0, visitedPages: 3, actionsUsed: 6, summary: 'Long enough summary with http://x.com source.', pendingVerification: true, hasRecentFinding: false });
  assert.equal(blocked.ok, false);
  const cleared = ev.canCompleteResearch({ findingsCount: 2, visitedPages: 3, actionsUsed: 6, summary: 'Long enough summary with http://x.com source.', pendingVerification: true, hasRecentFinding: true });
  assert.equal(cleared.ok, true);
});

test('completion gate blocks pending and insufficient, passes with evidence', () => {
  const pending = cmp.checkResearchEvidence({ findingsCount: 0, visitedPages: 3, actionsUsed: 6, summary: 'x', pendingVerification: true, hasRecentFinding: false });
  assert.equal(pending.ok, false);
  assert.equal(pending.blockedBy, 'pending');
  const insufficient = cmp.checkResearchEvidence({ findingsCount: 0, visitedPages: 1, actionsUsed: 2, summary: 'short' });
  assert.equal(insufficient.ok, false);
  assert.equal(insufficient.blockedBy, 'insufficient');
  const good = cmp.checkResearchEvidence({ findingsCount: 2, visitedPages: 3, actionsUsed: 6, summary: 'Long enough synthesized summary referencing http://x.com sources and recommendations.' });
  assert.equal(good.ok, true);
});

test('composeFinalAnswer appends sources and unknowns without synthesizing', async () => {
  const findings = [
    { id:'1', objectiveId:'o', key:'price', value:'100', status:'verified', source:{ url:'https://a.com', pageTitle:'A', evidenceText:'e', observedAt:1 }, confidence:0.9, verificationNotes:[] },
  ];
  const summary = 'Here is a clear recommendation referencing http://a.com and comparing the options with enough detail to be considered a real synthesis of the evidence available.';
  const out = await cmp.composeFinalAnswer({}, 'q', findings, '', summary);
  assert.match(out, /Sources:/);
  assert.match(out, /https:\/\/a\.com/);
  assert.match(out, /Unknowns\/limitations/);
});

test('research monitor nudges multi-findings and auto-navigates to named source', async () => {
  const base = () => {
    const calls = { decisions: [], recoveries: [], navs: [], stale: 0, reset: 0 };
    return {
      calls,
      deps: {
        tabId: 1,
        instruction: 'open youtube and find a system design playlist',
        saveFinding: false,
        findingsCount: 0,
        actionsUsed: 0,
        currentUrl: 'https://www.google.com/search?q=x',
        recoveryHistory: [],
        recordDecision: (d, r, o, n) => calls.decisions.push([d, r]),
        recordRecovery: (i, r) => calls.recoveries.push([i, r]),
        navigate: async (url) => { calls.navs.push(url); return { success: true }; },
        markStale: () => { calls.stale++; },
        resetProgress: () => { calls.reset++; },
      },
    };
  };

  const a = base();
  a.deps.findingsCount = 3; a.deps.saveFinding = true;
  const ra = await rm.maybeAutoAdvanceResearch(a.deps);
  assert.equal(ra.navigated, false);
  assert.ok(ra.messages.some(m => /multiple findings/i.test(m)));

  const b = base();
  b.deps.actionsUsed = 6;
  const rb = await rm.maybeAutoAdvanceResearch(b.deps);
  assert.equal(rb.navigated, true);
  assert.equal(b.calls.navs[0], 'https://www.youtube.com');
  assert.equal(b.calls.reset, 1);
  assert.ok(rb.messages.some(m => /SYSTEM AUTO-RECOVERY/.test(m)));

  const c = base();
  c.deps.actionsUsed = 6;
  c.deps.recoveryHistory = [{ issue: 'auto-alt-source: no findings after actions', recovery: 'https://www.youtube.com' }];
  const rc = await rm.maybeAutoAdvanceResearch(c.deps);
  assert.equal(rc.navigated, false);
  assert.equal(c.calls.navs.length, 0);
});

test('buildInitialMessages includes system prompt, context, and plan', () => {
  const intent = { type:'research', originalRequest:'x', objectives:['x'], requiresBrowser:true, requiresPageInteraction:true, requiresExternalResearch:true, requiresUserInput:false, explanation:'', confidence:0.9 };
  const plan = { id:'p', taskId:'t', intent, goal:'g', successCriteria:[], steps:[{ id:'s1', description:'Search sources', status:'pending', requiredTools:['navigate_to'] }] };
  const msgs = tc.buildInitialMessages({
    intent, plan, instruction: 'find best playlist',
    recentConversation: [{ role:'user', content:'hello' }, { role:'assistant', content:'hi there' }],
    previousTask: { instruction:'old task', summary:'old result that is quite long and detailed about prior work here', lastSnapshot:{ url:'https://x.com', title:'X' }, agentState:{ lastObservation:'obs', findings:[] } },
  });
  assert.equal(msgs[0].role, 'system');
  const last = msgs[msgs.length - 1];
  assert.equal(last.role, 'user');
  assert.match(last.content, /Current user request:\nfind best playlist/);
  assert.match(last.content, /Execution plan:\n1\. Search sources \[tools: navigate_to\]/);
  assert.match(last.content, /Previous task result\/summary/);
});

test('safety approval rules', () => {
  assert.equal(safety.isConsequentialAction('navigate_to', {}).yes, true);
  assert.equal(safety.isConsequentialAction('click_element', { reason: 'buy now' }).yes, true);
  assert.equal(safety.isConsequentialAction('click_element', { reason: 'open first video' }).yes, false);
  assert.equal(safety.needsApproval({ name:'navigate_to', args:{}, intent: mkIntent('action'), askBeforeConsequentialActions:true }).required, true);
  assert.equal(safety.needsApproval({ name:'navigate_to', args:{}, intent: mkIntent('page_read'), askBeforeConsequentialActions:true }).required, false);
  assert.equal(safety.needsApproval({ name:'navigate_to', args:{}, intent: mkIntent('research'), askBeforeConsequentialActions:true }).required, false);
  assert.equal(safety.needsApproval({ name:'click_element', args:{ reason:'submit the form' }, intent: mkIntent('action'), askBeforeConsequentialActions:true }).required, true);
  assert.equal(safety.needsApproval({ name:'click_element', args:{ reason:'submit' }, intent: mkIntent('action'), askBeforeConsequentialActions:false }).required, false);
});

test('tool policy per intent', () => {
  assert.equal(policy.isAllowedForIntent('click_element', mkIntent('general')), false);
  assert.equal(policy.isAllowedForIntent('click_element', mkIntent('page_read')), false);
  assert.equal(policy.isAllowedForIntent('inspect_page', mkIntent('page_read')), true);
  assert.equal(policy.isAllowedForIntent('click_element', mkIntent('action')), true);
  assert.equal(policy.isAllowedForIntent('navigate_to', mkIntent('research')), true);
  assert.equal(policy.isAllowedForIntent('click_element', mkIntent('clarification_required')), false);
});

test('finding verification corroborates same key/value', () => {
  const v = fu.verifyFindings([
    { id:'1', key:'price', value:'', source:{url:'https://a.com'}, status:'unverified', verificationNotes:[] },
    { id:'2', key:'price', value:'', source:{url:'https://b.com'}, status:'unverified', verificationNotes:[] },
  ]);
  assert.ok(v.every(f => f.status === 'verified'));
});
