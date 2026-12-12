import type { Finding } from '../shared/types';
import { truncate } from '../shared/utils';
import { completeText } from '../ai/openai-client';
import { verifyFindings, formatFindingsForPrompt } from './finding-utils';

export async function synthesizeResearchAnswer(settings: any, instruction: string, findings: Finding[], pageContext: string): Promise<string> {
  const verifiedFindings = verifyFindings(findings.map(f => ({ ...f, source: { ...f.source }, verificationNotes: [...(f.verificationNotes || [])] })));
  const prompt = [
    'You are WebPilot. Synthesize a direct answer to the user request using ONLY the findings and page context provided.',
    'Do not invent facts, prices, or features. Prefer corroborated/official/primary sources when present.',
    'If evidence is missing, conflicting, or unverified, say so clearly and do not guess.',
    'Return a clear structured answer with: short direct answer, key points/comparison, sources (URLs), unknowns/limitations.',
    'When findings conflict, explicitly call out the conflict.'
  ].join(' ');

  const res = await completeText({
    provider: settings.provider,
    messages: [
      { role: 'system', content: prompt },
      { role: 'user', content: 'User request:\n' + instruction + '\n\nFindings (with verification status):\n' + formatFindingsForPrompt(verifiedFindings) + '\n\nLatest page context:\n' + truncate(pageContext, 6000) }
    ],
    maxTokens: Math.max(700, settings.provider.maxOutputTokens),
  });
  return (res.text || '').trim();
}
