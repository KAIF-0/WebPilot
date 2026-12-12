export function formatToolResultForModel(result: any): string {
  return JSON.stringify(result);
}

export function buildPostToolStateMessage(stateUpdate: string): string {
  return 'STATE UPDATE (authoritative):\n' + stateUpdate + '\n\nDecide the next best action from this state. Do not repeat failed actions.';
}
