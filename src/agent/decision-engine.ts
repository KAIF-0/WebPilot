export function shouldForceInspectAfterNav(toolName: string): boolean {
  return !['inspect_page', 'get_page_info', 'wait_for_condition'].includes(toolName);
}

export function isResearchEvidenceSufficient(findingsCount: number, visitedPages: number, actionsUsed: number): boolean {
  return findingsCount > 0 || visitedPages >= 2 || actionsUsed >= 4;
}

export function buildRecoveryHint(lastCheckpointUrl?: string): string {
  return lastCheckpointUrl
    ? `Consider go_back or navigate_to a different source (last checkpoint: ${lastCheckpointUrl}).`
    : 'Consider go_back, use a different query, or navigate to a different source.';
}

export function isPastingFullInstructionIntoSearch(toolName: string, args: any, instruction: string): boolean {
  if (!(toolName === 'fill_field' || toolName === 'type_text')) return false;
  const text = String(args?.value ?? args?.text ?? '').trim().toLowerCase();
  const instr = String(instruction || '').trim().toLowerCase();
  if (!text || text.length < 40) return false;
  return text === instr || (instr.length >= 40 && (text.includes(instr) || instr.includes(text)));
}
