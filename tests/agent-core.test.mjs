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

test('finding verification corroborates same key/value', () => {
  const v = fu.verifyFindings([
    { id:'1', key:'price', value:'', source:{url:'https://a.com'}, status:'unverified', verificationNotes:[] },
    { id:'2', key:'price', value:'', source:{url:'https://b.com'}, status:'unverified', verificationNotes:[] },
  ]);
  assert.ok(v.every(f => f.status === 'verified'));
});
