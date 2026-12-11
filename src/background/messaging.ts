export async function sendToTab<T = unknown>(tabId: number, message: unknown): Promise<T> {
  return await chrome.tabs.sendMessage(tabId, message) as T;
}

export async function ensureContentScript(tabId: number): Promise<void> {
  try {
    await chrome.tabs.sendMessage(tabId, { type: 'PING' });
    return;
  } catch {
    // try to inject
    await chrome.scripting.executeScript({ target: { tabId }, files: ['content-scripts/content.js'] });
    // wait briefly for init
    await new Promise((r) => setTimeout(r, 150));
    await chrome.tabs.sendMessage(tabId, { type: 'PING' });
  }
}

export function broadcastSessionUpdate(tabId: number) {
  chrome.runtime.sendMessage({ type: 'SESSION_UPDATED', tabId }).catch(() => {});
}
export function broadcastTaskEvent(tabId: number, kind: string, message: string) {
  chrome.runtime.sendMessage({ type: 'TASK_EVENT', tabId, event: { kind, message, at: Date.now() } }).catch(() => {});
}
