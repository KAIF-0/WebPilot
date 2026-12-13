import type { AgentDecision } from '../shared/types';
import { truncate } from '../shared/utils';
import { suggestAlternativeSource } from './recovery';
import { buildRecoveryHint } from './decision-engine';

export interface ResearchMonitorDeps {
  tabId: number;
  instruction: string;
  saveFinding: boolean;
  findingsCount: number;
  actionsUsed: number;
  currentUrl: string;
  recoveryHistory: Array<{ issue?: string; recovery?: string }>;
  recordDecision: (decision: AgentDecision['decision'], reason: string, observation: string, nextAction: string) => void;
  recordRecovery: (issue: string, recovery: string, code?: string) => void;
  navigate: (url: string) => Promise<any>;
  markStale: () => void;
  resetProgress: () => void;
}

export async function maybeAutoAdvanceResearch(deps: ResearchMonitorDeps): Promise<{ navigated: boolean; messages: string[] }> {
  const messages: string[] = [];
  const { saveFinding, findingsCount, actionsUsed, instruction, currentUrl, recoveryHistory } = deps;

  if (saveFinding && findingsCount >= 3) {
    deps.recordDecision('VERIFY', 'Multiple findings collected.', 'findings=' + findingsCount, 'Verify/synthesize if sufficient; otherwise collect one more authoritative source.');
    messages.push('You have collected multiple findings. If evidence is sufficient, synthesize and call done. If not, gather one more authoritative source or verify contradictions.');
    return { navigated: false, messages };
  }

  if (findingsCount === 0 && actionsUsed >= 6) {
    deps.recordDecision('TRY_ALTERNATIVE', 'No findings saved after several actions.', 'actions=' + actionsUsed, 'Change strategy: navigate to a better source or extract/save evidence.');
    const alt = suggestAlternativeSource(instruction, currentUrl);
    const altHost = (() => { try { return alt.navigateTo ? new URL(alt.navigateTo).hostname.replace(/^www\./, '') : ''; } catch { return ''; } })();
    const onAltHost = altHost && currentUrl.includes(altHost);
    const alreadyTriedAlt = (recoveryHistory || []).some(r => (r.issue || '').includes('auto-alt-source') && (r.recovery || '').includes(alt.navigateTo || '___'));
    if (alt.navigateTo && !onAltHost && !alreadyTriedAlt) {
      deps.recordDecision('NAVIGATE', 'Auto recovery: switching to more relevant source.', alt.navigateTo, 'Navigate then inspect.');
      deps.recordRecovery('auto-alt-source: no findings after actions', alt.navigateTo, 'NO_PROGRESS');
      const navRes = await deps.navigate(alt.navigateTo);
      deps.markStale();
      if (navRes?.success) deps.resetProgress();
      messages.push('SYSTEM AUTO-RECOVERY: navigated to ' + alt.navigateTo + ' because current path was not yielding evidence. Result: ' + truncate(JSON.stringify(navRes), 800) + '. You MUST inspect_page now before acting.');
      return { navigated: true, messages };
    }
    messages.push('No findings saved yet. ' + alt.reason + (alt.navigateTo ? (' Suggested navigate_to: ' + alt.navigateTo + '.') : '') + ' If relevant results are visible, extract/read them and call save_finding with sourceUrl+evidenceText. ' + buildRecoveryHint(currentUrl));
  }

  return { navigated: false, messages };
}
