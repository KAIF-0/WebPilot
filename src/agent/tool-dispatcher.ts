import { sendToTab } from '../background/messaging';
import { assertToolAllowed } from './tool-policy';
import type { AgentMode } from './tool-policy';

export async function dispatchPageTool(tabId: number, mode: AgentMode, toolName: string, message: any): Promise<any> {
  assertToolAllowed(mode, toolName);
  return await sendToTab(tabId, message);
}
