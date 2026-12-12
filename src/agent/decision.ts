import { actionDecisionSchema } from '../shared/schemas/agent';

export type ActionDecision = import('../shared/schemas/agent').ActionDecisionParsed;

export function parseActionDecision(text: string): ActionDecision | null {
  const m = String(text || '').match(/{[sS]*}/);
  if (!m) return null;
  try {
    const obj = JSON.parse(m[0]);
    const parsed = actionDecisionSchema.safeParse(obj);
    return parsed.success ? parsed.data : null;
  } catch { return null; }
}
