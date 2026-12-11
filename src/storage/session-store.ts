import type { TabSession } from '../shared/types';

const PREFIX = 'webpilot_session_';
const key = (tabId: number) => `${PREFIX}${tabId}`;

export async function loadSession(tabId: number): Promise<TabSession | undefined> {
  try {
    const k = key(tabId);
    const raw = await chrome.storage.session.get(k);
    const v = raw[k];
    if (!v || typeof v !== 'object') return undefined;
    if ((v as any).tabId !== tabId) return undefined;
    return v as TabSession;
  } catch {
    return undefined;
  }
}

export async function saveSession(session: TabSession): Promise<void> {
  try {
    // strip runtime-only/non-serializable fields
    const { ...plain } = session as any;
    delete plain.abortController;
    delete plain.portConnected;
    await chrome.storage.session.set({ [key(session.tabId)]: plain });
  } catch {
    // ignore quota/availability issues
  }
}

export async function removeSession(tabId: number): Promise<void> {
  try { await chrome.storage.session.remove(key(tabId)); } catch {}
}

export async function loadAllSessions(): Promise<TabSession[]> {
  try {
    const all = await chrome.storage.session.get(null);
    const out: TabSession[] = [];
    for (const [k, v] of Object.entries(all)) {
      if (k.startsWith(PREFIX) && v && typeof v === 'object') out.push(v as TabSession);
    }
    return out;
  } catch { return []; }
}
