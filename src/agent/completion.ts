import type { Finding } from '../shared/types';
import { sessionManager } from '../background/session-manager';
import { broadcastSessionUpdate } from '../background/messaging';
import { canCompleteResearch } from './evaluator';
import { isResearchEvidenceSufficient, buildRecoveryHint } from './decision-engine';
import { synthesizeResearchAnswer } from './synthesis';
import { recordDecision } from './task-records';
import { push } from './chat';

export type ResearchEvidenceGate =
  | { ok: true }
  | { ok: false; blockedBy: 'pending' | 'insufficient'; code: 'EVIDENCE_REQUIRED'; reason: string; message: string; recovery: string; decision: 'VERIFY' | 'CONTINUE'; decisionReason: string };

export function checkResearchEvidence(args: {
  findingsCount: number;
  visitedPages: number;
  actionsUsed: number;
  summary: string;
  pendingVerification?: boolean;
  hasRecentFinding?: boolean;
  pendingReason?: string;
  checkpointUrl?: string;
}): ResearchEvidenceGate {
  const { findingsCount, visitedPages, actionsUsed, summary, pendingVerification, hasRecentFinding, pendingReason, checkpointUrl } = args;
  const evidenceGate = canCompleteResearch({ findingsCount, visitedPages, actionsUsed, summary, pendingVerification, hasRecentFinding });

  if (!evidenceGate.ok && pendingVerification) {
    return {
      ok: false,
      blockedBy: 'pending',
      code: 'EVIDENCE_REQUIRED',
      reason: pendingReason || 'Opened page not yet verified with saved evidence.',
      message: 'You must verify the opened page and save evidence before completing.',
      recovery: 'Inspect/read the opened page, then call save_finding with sourceUrl + evidenceText. If irrelevant, go_back and try another result.',
      decision: 'VERIFY',
      decisionReason: 'Done blocked: pending verification without saved evidence.',
    };
  }

  if (!isResearchEvidenceSufficient(findingsCount, visitedPages, actionsUsed) || !evidenceGate.ok) {
    return {
      ok: false,
      blockedBy: 'insufficient',
      code: 'EVIDENCE_REQUIRED',
      reason: evidenceGate.reason || 'insufficient browsing evidence.',
      message: 'Research is not complete: ' + (evidenceGate.reason || 'insufficient browsing evidence.'),
      recovery: 'Navigate/search relevant sources, inspect pages, save_finding with URLs/evidence, then call done. ' + buildRecoveryHint(checkpointUrl),
      decision: 'CONTINUE',
      decisionReason: 'Done called without enough evidence.',
    };
  }

  return { ok: true };
}

export async function composeFinalAnswer(settings: any, instruction: string, findings: Finding[], pageContext: string, summary: string): Promise<string> {
  const hasSynthesis = summary.length > 120 && /source|http|unknown|limitation|compare|recommend|sources/i.test(summary);
  let finalText = summary;
  if ((!hasSynthesis && findings.length > 0) || (findings.length === 0)) {
    try { finalText = await synthesizeResearchAnswer(settings, instruction, findings, pageContext); } catch { /* keep summary */ }
  }
  if (findings.length > 0 && !/Sources?:/i.test(finalText)) {
    finalText += '\n\nSources:\n' + findings.slice(0, 8).map(f => '- ' + (f.source.pageTitle || 'Source') + ' (' + f.source.url + ')').join('\n');
  }
  if (findings.length > 0 && !/Unknowns|Limitations/i.test(finalText)) {
    finalText += '\n\nUnknowns/limitations: Verify live details on the source pages; evidence is limited to visited pages.';
  }
  if (findings.length === 0 && !/Unknowns|Limitations|could not|unable|blocked/i.test(finalText)) {
    finalText += '\n\nUnknowns/limitations: No structured findings were saved; verify this answer from the visited pages.';
  }
  return finalText;
}

export async function finalizePartialResearch(settings: any, instruction: string, findings: Finding[], pageContext: string): Promise<string> {
  let text = '';
  try { text = await synthesizeResearchAnswer(settings, instruction, findings, pageContext); } catch { text = ''; }
  if (findings?.length && !/Sources?:/i.test(text)) {
    text += '\n\nSources:\n' + findings.slice(0, 8).map(f => '- ' + f.source.pageTitle + ' (' + f.source.url + ')').join('\n');
  }
  if (!/Unknowns|Limitations/i.test(text)) text += '\n\nUnknowns/limitations: Stopped due to turn/time budget before full verification.';
  return text;
}

export function finalizePlainDone(tabId: number, summary: string, status: string) {
  const decision = status === 'needs_user' ? 'ASK_USER' : (status === 'completed' ? 'COMPLETE' : 'REJECT');
  recordDecision(tabId, decision, 'Model finished with status ' + status, summary, 'Return status to user.');
  sessionManager.updateTask(tabId, t => {
    t.status = status === 'needs_user' ? 'waiting_for_user' : status === 'failed' ? 'failed' : status === 'unsupported' ? 'unsupported' : 'completed';
    t.summary = summary;
    if (t.agentState) {
      t.agentState.lastObservation = summary;
      if (status === 'completed') t.agentState.currentPlan?.steps.forEach(s => { if (s.status !== 'failed') s.status = 'completed'; });
      t.plan = (t.agentState.currentPlan?.steps || []).map(s => ({ id: s.id, description: s.description, status: s.status === 'completed' ? 'done' : s.status === 'running' ? 'active' : s.status === 'failed' ? 'failed' : 'pending' }));
    }
  });
  push(tabId, 'assistant', summary);
  sessionManager.setAbort(tabId, undefined);
  broadcastSessionUpdate(tabId);
}
