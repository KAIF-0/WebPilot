import type { IntentClassification, PageSnapshot, Finding } from '../shared/types';
import { uid, truncate } from '../shared/utils';
import { getSettings } from '../storage/settings-store';
import { sessionManager } from '../background/session-manager';
import { sendToTab } from '../background/messaging';
import { normalizeKey } from './finding-utils';
import { isAllowedForIntent } from './tool-policy';

function missingArg(name: string, arg: string) {
  return { success: false, error: { code: 'INVALID_ACTION_ARGS', message: 'Missing required argument \"' + arg + '\" for ' + name + '.', recovery: 'Call the tool with required args. For element tools, use a real ref from the latest inspect_page/find_element result.' } };
}

export async function execTool(tabId: number, name: string, args: any, intent: IntentClassification): Promise<any> {
  if (!isAllowedForIntent(name, intent)) {
    return { success: false, error: { code: 'PERMISSION_DENIED', message: 'Tool ' + name + ' is not allowed for ' + intent.type + ' intent.', recovery: 'Use an allowed tool for this intent.' } };
  }
  // Hard mode blocks (defense in depth)
  if (intent.type === 'page_read' && ['click_element','fill_field','type_text','select_option','set_checkbox','select_radio','hover_element','press_key','navigate_to','go_back'].includes(name)) {
    return { success: false, error: { code: 'PERMISSION_DENIED', message: 'Tool ' + name + ' is blocked in page_read mode.', recovery: 'Use read-only tools only.' } };
  }
  // Arg validation to prevent undefined-ref loops
  const badRef = (v:any) => !v || v === 'undefined' || v === 'null';
  if (['click_element','read_element','scroll_to_element','select_radio','hover_element'].includes(name) && badRef(args?.ref)) return missingArg(name, 'ref');
  if (name === 'fill_field') { if (badRef(args?.ref)) return missingArg(name, 'ref'); if (args?.value === undefined) return missingArg(name, 'value'); }
  if (name === 'type_text') { if (badRef(args?.ref)) return missingArg(name, 'ref'); if (args?.text === undefined) return missingArg(name, 'text'); }
  if (name === 'select_option') { if (badRef(args?.ref)) return missingArg(name, 'ref'); if (args?.value === undefined) return missingArg(name, 'value'); }
  if (name === 'set_checkbox') { if (badRef(args?.ref)) return missingArg(name, 'ref'); if (typeof args?.checked !== 'boolean') return missingArg(name, 'checked'); }
  if (name === 'press_key' && !args?.key) return missingArg(name, 'key');
  if (name === 'navigate_to' && !args?.url) return missingArg(name, 'url');
  if (name === 'find_element' && !args?.description) return missingArg(name, 'description');
  if (name === 'wait_for_condition' && !args?.condition) return missingArg(name, 'condition');
  switch (name) {
    case 'get_page_info': return await sendToTab(tabId, { type: 'GET_PAGE_INFO' });
    case 'inspect_page': {
      const settings = await getSettings();
      const r: any = await sendToTab(tabId, { type: 'INSPECT_PAGE', maxChars: settings.agent.maxSnapshotChars });
      if (r?.success && r.data) {
        const snap = r.data as PageSnapshot;
        sessionManager.updateTask(tabId, t => {
          t.lastSnapshot = snap; t.lastProgressAt = Date.now();
          if (t.agentState) {
            t.agentState.visitedPages.push({ url: snap.url, title: snap.title, at: Date.now() });
            if (t.agentState.visitedPages.length > 30) t.agentState.visitedPages = t.agentState.visitedPages.slice(-30);
            t.agentState.lastObservation = 'Inspected ' + snap.url;
            t.agentState.checkpoints.push({ id: uid('cp'), at: Date.now(), url: snap.url, note: 'snapshot', snapshotHash: snap.hash });
            if (t.agentState.checkpoints.length > 20) t.agentState.checkpoints = t.agentState.checkpoints.slice(-20);
          }
        });
      }
      return r;
    }
    case 'save_finding': {
      const key = String(args.key || args.objectiveId || 'finding');
      const value = args.value ?? '';
      const evidenceText = truncate(String(args.evidenceText || ''), 1500);
      const source = {
        url: String(args.sourceUrl || sessionManager.get(tabId)?.url || ''),
        pageTitle: String(args.sourceTitle || sessionManager.get(tabId)?.title || ''),
        evidenceText,
        observedAt: Date.now(),
      };
      const finding: Finding = {
        id: uid('f'),
        objectiveId: String(args.objectiveId || key),
        key,
        value,
        status: (args.status || 'unverified') as Finding['status'],
        source,
        confidence: typeof args.confidence === 'number' ? Math.max(0, Math.min(1, args.confidence)) : 0.5,
        verificationNotes: args.verificationNotes ? [String(args.verificationNotes)] : [],
      };
      sessionManager.updateTask(tabId, t => {
        if (!t.agentState) return;
        const normKey = normalizeKey(String(key || args.objectiveId || ''));
        if (normKey) {
          const prev = t.agentState.findings.filter(f => normalizeKey(String((f as any).key || f.objectiveId || '')) === normKey);
          if (prev.length) {
            const same = prev.some(p => String(p.value).toLowerCase().trim() === String(value).toLowerCase().trim());
            finding.status = same ? (finding.status === 'unverified' ? 'verified' : finding.status) : 'contradictory';
            finding.verificationNotes = Array.from(new Set([...(finding.verificationNotes||[]), same ? 'Corroborates prior finding for same key.' : 'Contradicts prior finding for same key.']));
            if (!same) for (const p of prev) { p.status = 'contradictory'; p.verificationNotes = Array.from(new Set([...(p.verificationNotes||[]), 'Contradicted by later finding.'])); }
          }
        }
        t.agentState.findings.push(finding);
        if (t.agentState.findings.length > 40) t.agentState.findings = t.agentState.findings.slice(-40);
        t.agentState.lastObservation = 'Saved finding (' + finding.status + ') from ' + source.url;
        t.lastProgressAt = Date.now();
      });
      return { success: true, data: { findingId: finding.id, status: finding.status, key }, verification: { status: 'verified', evidence: 'Finding saved: ' + finding.status }, changed: true };
    }
    case 'find_element': return await sendToTab(tabId, { type: 'FIND_ELEMENT', description: String(args.description || '') });
    case 'click_element': return await sendToTab(tabId, { type: 'CLICK_ELEMENT', ref: String(args.ref) });
    case 'fill_field': return await sendToTab(tabId, { type: 'FILL_FIELD', ref: String(args.ref), value: String(args.value ?? '') });
    case 'type_text': return await sendToTab(tabId, { type: 'TYPE_TEXT', ref: String(args.ref), text: String(args.text ?? ''), append: Boolean(args.append) });
    case 'select_option': return await sendToTab(tabId, { type: 'SELECT_OPTION', ref: String(args.ref), value: String(args.value ?? '') });
    case 'set_checkbox': return await sendToTab(tabId, { type: 'SET_CHECKBOX', ref: String(args.ref), checked: Boolean(args.checked) });
    case 'select_radio': return await sendToTab(tabId, { type: 'SELECT_RADIO', ref: String(args.ref) });
    case 'hover_element': return await sendToTab(tabId, { type: 'HOVER_ELEMENT', ref: String(args.ref) });
    case 'scroll_page': return await sendToTab(tabId, { type: 'SCROLL_PAGE', direction: args.direction || 'down', amount: args.amount });
    case 'scroll_to_element': return await sendToTab(tabId, { type: 'SCROLL_TO_ELEMENT', ref: String(args.ref) });
    case 'press_key': return await sendToTab(tabId, { type: 'PRESS_KEY', key: String(args.key), ref: args.ref });
    case 'extract_links': return await sendToTab(tabId, { type: 'EXTRACT_LINKS', limit: args.limit || 30 });
    case 'read_element': return await sendToTab(tabId, { type: 'READ_ELEMENT', ref: String(args.ref) });
    case 'wait_for_condition': return await sendToTab(tabId, { type: 'WAIT_FOR_CONDITION', condition: args.condition, value: args.value, timeoutMs: args.timeoutMs || 5000 });
    case 'navigate_to': {
      const url = String(args.url || '');
      const r: any = await sendToTab(tabId, { type: 'NAVIGATE_TO', url });
      sessionManager.updateTask(tabId, t => {
        if (t.agentState) {
          t.agentState.navigationHistory.push({ url, at: Date.now(), reason: 'navigate_to' });
          if (t.agentState.navigationHistory.length > 50) t.agentState.navigationHistory = t.agentState.navigationHistory.slice(-50);
          t.agentState.lastObservation = 'Navigated to ' + url;
          t.agentState.checkpoints.push({ id: uid('cp'), at: Date.now(), url, note: 'navigate_to' });
          if (t.agentState.checkpoints.length > 20) t.agentState.checkpoints = t.agentState.checkpoints.slice(-20);
        }
      });
      return r;
    }
    case 'go_back': {
      const r: any = await sendToTab(tabId, { type: 'GO_BACK' });
      sessionManager.updateTask(tabId, t => {
        if (t.agentState) {
          const url = sessionManager.get(tabId)?.url || '';
          t.agentState.navigationHistory.push({ url, at: Date.now(), reason: 'go_back' });
          t.agentState.lastObservation = 'Went back to previous page';
          t.agentState.checkpoints.push({ id: uid('cp'), at: Date.now(), url, note: 'go_back' });
          if (t.agentState.checkpoints.length > 20) t.agentState.checkpoints = t.agentState.checkpoints.slice(-20);
        }
      });
      return r;
    }
    default: return { success: false, error: { code: 'UNKNOWN_ERROR', message: 'Unknown tool ' + name, recovery: 'Use a supported tool.' } };
  }
}
