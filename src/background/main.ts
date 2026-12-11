import { getSettings, saveSettings, clearSettings, normalizeSettings } from '../storage/settings-store';
import { testProvider } from '../ai/openai-client';
import { uiToBg } from '../shared/types/messages';
import { sessionManager } from './session-manager';
import { runTask, answerQuestion, resolveApproval, cancelTask, pauseTask, resumeTask } from '../agent/orchestrator';
import { runGeneralChat } from '../agent/general-chat';
import { toErrorMessage } from '../shared/errors';

export function initBackground() {
  void sessionManager.hydrate();
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});

  chrome.runtime.onMessage.addListener((raw, _sender, sendResponse) => {
    const parsed = uiToBg.safeParse(raw);
    if (!parsed.success) return;
    const msg = parsed.data;
    (async () => {
      await sessionManager.hydrate();
      switch (msg.type) {
        case 'PANEL_HELLO':
        case 'PANEL_PING': {
          const tab = await getTab(msg.tabId);
          const session = sessionManager.getOrCreate(msg.tabId, tab?.windowId ?? 0, tab?.url ?? '', tab?.title ?? '');
          sessionManager.markPort(msg.tabId, true);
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
          const saved = await saveSettings(normalized);
          return { ok: true, settings: saved };
        }
        case 'CLEAR_SETTINGS': await clearSettings(); return { ok: true };
        case 'TEST_PROVIDER': {
          const base = msg.settings ? normalizeSettings(msg.settings) : await getSettings();
          const result = await testProvider(base.provider);
          if (result.ok && msg.settings) {
            await saveSettings({ ...normalizeSettings(msg.settings), setupComplete: true });
          }
          return { ok: true, result, settings: await getSettings() };
        }
        case 'CLEAR_SESSION': {
          sessionManager.clearSession(msg.tabId);
          const tab = await getTab(msg.tabId);
          sessionManager.getOrCreate(msg.tabId, tab?.windowId ?? 0, tab?.url ?? '', tab?.title ?? '');
          return { ok: true, session: sessionManager.get(msg.tabId) };
        }
        case 'PANEL_CLOSING': {
          sessionManager.handlePanelClosed(msg.tabId);
          return { ok: true };
        }
        case 'GENERAL_CHAT_SEND': {
          const tab = await getTab(msg.tabId);
          if (!tab?.id) return { ok: false, error: 'Tab not available.' };
          sessionManager.getOrCreate(tab.id, tab.windowId ?? 0, tab.url ?? '', tab.title ?? '');
          runGeneralChat(tab.id, msg.message, msg.includePage).catch((e) => console.error('general chat error', e));
          return { ok: true, session: sessionManager.get(tab.id) };
        }
        case 'GENERAL_CHAT_CLEAR': {
          sessionManager.clearGeneralChat(msg.tabId);
          return { ok: true, session: sessionManager.get(msg.tabId) };
        }
        case 'GENERAL_CHAT_SET_INCLUDE_PAGE': {
          sessionManager.setGeneralIncludePage(msg.tabId, msg.includePage);
          return { ok: true, session: sessionManager.get(msg.tabId) };
        }
      }
    })().then(sendResponse).catch((e) => sendResponse({ ok: false, error: toErrorMessage(e) }));
    return true;
  });

  chrome.runtime.onConnect.addListener((port) => {
    if (port.name !== 'webpilot-panel') return;
    let tabId: number | undefined;
    port.onMessage.addListener((m) => {
      if (m && typeof m.tabId === 'number') {
        tabId = m.tabId;
        sessionManager.markPort(m.tabId, true);
      }
    });
    port.onDisconnect.addListener(() => {
      if (typeof tabId === 'number') sessionManager.handlePanelClosed(tabId);
    });
  });

  chrome.tabs.onRemoved.addListener((tabId) => { sessionManager.handleTabClosed(tabId); });
  chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
    if (changeInfo.status === 'complete' || changeInfo.url || changeInfo.title) {
      sessionManager.touch(tabId, { url: tab.url, title: tab.title });
    }
  });
}

async function getTab(tabId: number): Promise<chrome.tabs.Tab | undefined> {
  try { return await chrome.tabs.get(tabId); } catch { return undefined; }
}





