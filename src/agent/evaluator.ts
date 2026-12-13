export function canCompleteResearch(args: { findingsCount: number; visitedPages: number; actionsUsed: number; summary: string; pendingVerification?: boolean; hasRecentFinding?: boolean }): { ok: boolean; reason?: string } {
  const { findingsCount, visitedPages, actionsUsed, summary, pendingVerification, hasRecentFinding } = args;
  if (pendingVerification && !hasRecentFinding) {
    return { ok: false, reason: 'A page/result was opened but no evidence was saved after it. Inspect/read and save_finding first.' };
  }
  if (findingsCount === 0 && visitedPages < 2 && actionsUsed < 4) {
    return { ok: false, reason: 'No saved findings and insufficient browsing evidence.' };
  }
  if (findingsCount === 0 && actionsUsed >= 4) {
    return { ok: false, reason: 'Browsing happened but no findings were saved. Save evidence before completing.' };
  }
  if (summary.trim().length < 20) {
    return { ok: false, reason: 'Summary is too thin.' };
  }
  return { ok: true };
}

export function hasSourceCitation(text: string): boolean {
  return /https?:\/\/|Sources?:/i.test(text || '');
}

export function looksRelevantToRequest(request: string, pageTitle: string, pageUrl: string, pageText: string): boolean {
  const stop = new Set(['the','a','an','and','or','to','for','of','in','on','at','by','with','from','is','are','be','this','that','it','me','my','please','open','find','search','best','good','top','show','get']);
  const tokens = String(request || '').toLowerCase().split(/[^a-z0-9]+/).filter(t => t.length >= 3 && !stop.has(t)).slice(0, 10);
  if (!tokens.length) return true;
  const hay = (String(pageTitle||'') + ' ' + String(pageUrl||'') + ' ' + String(pageText||'').slice(0, 1500)).toLowerCase();
  let hits = 0;
  for (const t of tokens) if (hay.includes(t)) hits++;
  return hits >= Math.min(2, tokens.length);
}
