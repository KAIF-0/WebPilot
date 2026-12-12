import type { Finding } from '../shared/types';

export function normalizeKey(k: string) {
  return String(k || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

export function verifyFindings(findings: Finding[]): Finding[] {
  const cloned = findings.map(f => ({ ...f, source: { ...f.source }, verificationNotes: [...(f.verificationNotes || [])] }));
  const byKey = new Map<string, Finding[]>();
  for (const f of cloned) {
    const key = normalizeKey((f as any).key || f.objectiveId || f.value?.toString?.().slice(0, 40) || '');
    if (!key) continue;
    const arr = byKey.get(key) || [];
    arr.push(f);
    byKey.set(key, arr);
  }
  for (const [key, arr] of byKey.entries()) {
    if (arr.length < 2) continue;
    const vals = arr.map(a => normalizeKey(String(a.value ?? '')));
    const uniq = Array.from(new Set(vals));
    if (uniq.length === 1) {
      for (const f of arr) {
        if (f.status === 'unverified') f.status = 'verified';
        f.verificationNotes = Array.from(new Set([...(f.verificationNotes || []), 'Corroborated by multiple observations.']));
      }
    } else {
      for (const f of arr) {
        f.status = 'contradictory';
        f.verificationNotes = Array.from(new Set([...(f.verificationNotes || []), 'Conflicting values observed for ' + key + '.']));
      }
    }
  }
  return cloned;
}

export function formatFindingsForPrompt(findings: Finding[]): string {
  if (!findings.length) return 'No findings saved.';
  const verified = verifyFindings(findings);
  return verified.map((f, i) => {
    const key = (f as any).key || f.objectiveId;
    return [
      String(i + 1) + '. [' + f.status + '] ' + (key ? key + ': ' : '') + String(f.value),
      '   Source: ' + (f.source.pageTitle || 'Untitled') + ' (' + f.source.url + ')',
      '   Evidence: ' + truncate(f.source.evidenceText || '', 220),
      f.verificationNotes?.length ? '   Notes: ' + f.verificationNotes.join(' | ') : ''
    ].filter(Boolean).join('\n');
  }).join('\n');
}

function truncate(s: string, n: number) { return s.length > n ? s.slice(0, n) + '...' : s; }
