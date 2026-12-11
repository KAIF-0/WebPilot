import { getSettings, saveSettings, clearSettings } from '../storage/settings-store';
import { testProvider } from '../ai/openai-client';
import { uiToBg } from '../shared/types/messages';
import { normalizeSettings } from '../storage/settings-store';
import { sessionManager } from './session-manager';
import { runTask, answerQuestion, resolveApproval, cancelTask, pauseTask, resumeTask } from '../agent/orchestrator';
import { toErrorMessage } from '../shared/errors';

export default defineBackground(() => {
  // Open side panel on action click.
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});

  chrome.runtime.onMessage.addListener((raw, sender, sendResponse) => {
    const parsed = uiToBg.safeParse(raw);
    if (!parsed.success) return; // not for us
    const msg = parsed.data;
    (async () => {
      switch (msg.type) {
        case 'PANEL_HELLO':
        case 'PANEL_PING': {
          const tab = await getTab(msg.tabId);
          const session = sessionManager.getOrCreate(msg.tabId, tab?.windowId ?? 0, tab?.url ?? '', tab?.title ?? '');
          // cancel session on port disconnect handled by sidepanel; also support explicit hello
          return { ok: true, session };
        }
        case 'GET_SESSION': {
          const tab = await getTab(msg.tabId);
          const session = sessionManager.getOrCreate(msg.tabId, tab?.windowId ?? 0, tab?.url ?? '', tab?.title ?? '');
          sessionManager.touch(msg.tabId, { url: tab?.url ?? session.url, title: tab?.title ?? session.title });
          return { ok: true, session: sessionManager.get(msg.tabId) };
        }
        case 'START_TASK': {
          const tab = await getTab(msg.tabId);
          if (!tab?.id) return { ok: false, error: 'Tab not available.' };
          sessionManager.getOrCreate(tab.id, tab.windowId ?? 0, tab.url ?? '', tab.title ?? '');
          runTask(tab.id, msg.instruction).catch((e) => console.error('runTask error', e));
          return { ok: true, session: sessionManager.get(tab.id) };
        }
        case 'CANCEL_TASK': cancelTask(msg.tabId); return { ok: true, session: sessionManager.get(msg.tabId) };
        case 'PAUSE_TASK': pauseTask(msg.tabId); return { ok: true, session: sessionManager.get(msg.tabId) };
        case 'RESUME_TASK': resumeTask(msg.tabId); return { ok: true, session: sessionManager.get(msg.tabId) };
        case 'ANSWER_QUESTION': answerQuestion(msg.tabId, msg.questionId, msg.answer); return { ok: true, session: sessionManager.get(msg.tabId) };
        case 'APPROVAL_DECISION': resolveApproval(msg.tabId, msg.approvalId, msg.approved); return { ok: true, session: sessionManager.get(msg.tabId) };
        case 'GET_SETTINGS': return { ok: true, settings: await getSettings() };
        case 'SAVE_SETTINGS': {
          const normalized = normalizeSettings(msg.settings);
          // preserve existing key if masked placeholder wasn't changed? UI sends full key.
          const saved = await saveSettings(normalized);
          return { ok: true, settings: saved };
        }
        case 'CLEAR_SETTINGS': await clearSettings(); return { ok: true };
        case 'TEST_PROVIDER': {
          const base = msg.settings ? normalizeSettings(msg.settings) : await getSettings();
          const result = await testProvider(base.provider);
          // mark setup complete only if ok and we're saving real config
          if (result.ok && msg.settings) {
            await saveSettings({ ...base, setupComplete: true });
          }
          return { ok: true, result, settings: await getSettings() };
        }
        case 'CLEAR_SESSION': {
          sessionManager.clearSession(msg.tabId);
          const tab = await getTab(msg.tabId);
          sessionManager.getOrCreate(msg.tabId, tab?.windowId ?? 0, tab?.url ?? '', tab?.title ?? '');
          return { ok: true, session: sessionManager.get(msg.tabId) };
        }
      }
    })().then(sendResponse).catch((e) => sendResponse({ ok: false, error: toErrorMessage(e) }));
    return true;
  });

  chrome.tabs.onRemoved.addListener((tabId) => {
    sessionManager.handleTabClosed(tabId);
  });

  chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
    if (changeInfo.status === 'complete' || changeInfo.url || changeInfo.title) {
      sessionManager.touch(tabId, { url: tab.url, title: tab.title });
    }
  });
});

async function getTab(tabId: number): Promise<chrome.tabs.Tab | undefined> {
  try { return await chrome.tabs.get(tabId); } catch { return undefined; }
}
