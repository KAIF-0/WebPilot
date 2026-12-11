import type { TabSession, TaskRuntime, SessionStatus, ChatMessage } from '../shared/types';
import { uid } from '../shared/utils';
import { saveSession, removeSession, loadAllSessions } from '../storage/session-store';

interface LiveSession extends TabSession {
  abortController?: AbortController;
  portConnected: boolean;
}

class SessionManager {
  private sessions = new Map<number, LiveSession>();
  private hydrated = false;

  private hydratePromise: Promise<void> | null = null;
  async hydrate() {
    if (this.hydrated) return;
    if (this.hydratePromise) return this.hydratePromise;
    this.hydratePromise = (async () => {
      const saved = await loadAllSessions();
      for (const s of saved) {
        const session: LiveSession = { ...s, portConnected: false, abortController: undefined };
        // If worker died mid-task, we cannot resume the old async loop.
        if (session.currentTask && ['planning','executing','inspecting','verifying','waiting_for_user','paused'].includes(session.currentTask.status)) {
          session.currentTask.status = 'failed';
          session.currentTask.lastError = {
            code: 'UNKNOWN_ERROR',
            message: 'Task was interrupted because the extension service worker restarted.',
            recovery: 'Type "continue" to resume on this page, or start a new task.',
          };
          session.currentTask.pendingQuestion = undefined;
          session.currentTask.pendingApproval = undefined;
          session.status = 'failed';
          session.conversation = [...(session.conversation || []), {
            id: uid('m'),
            role: 'assistant',
            content: 'Task was interrupted because the extension service worker restarted.\n\nNext step: Type "continue" to resume, or send a new instruction.',
            createdAt: Date.now(),
            meta: { kind: 'error' },
          }];
        }
        session.generalChat = session.generalChat || { messages: [], includePage: true, busy: false };
        session.generalChat.busy = false;
        this.sessions.set(session.tabId, session);
      }
      this.hydrated = true;
    })();
    return this.hydratePromise;
  }

  get(tabId: number): LiveSession | undefined { return this.sessions.get(tabId); }

  getOrCreate(tabId: number, windowId: number, url: string, title: string): LiveSession {
    const existing = this.sessions.get(tabId);
    if (existing) {
      if (!existing.generalChat) existing.generalChat = { messages: [], includePage: true, busy: false };
      if (url) existing.url = url;
      if (title) existing.title = title;
      if (windowId) existing.windowId = windowId;
      existing.lastActivityAt = Date.now();
      this.persist(tabId);
      return existing;
    }
    const s: LiveSession = {
      sessionId: uid('sess'),
      tabId,
      windowId,
      url,
      title,
      status: 'idle',
      conversation: [],
      generalChat: { messages: [], includePage: true, busy: false },
      createdAt: Date.now(),
      lastActivityAt: Date.now(),
      portConnected: false,
    };
    this.sessions.set(tabId, s);
    this.persist(tabId);
    return s;
  }

  markPort(tabId: number | undefined, connected: boolean) {
    if (tabId === undefined) return;
    const s = this.sessions.get(tabId); if (!s) return;
    s.portConnected = connected; s.lastActivityAt = Date.now();
    this.persist(tabId);
  }

  touch(tabId: number, patch: Partial<Pick<TabSession, 'url' | 'title' | 'status'>>) {
    const s = this.sessions.get(tabId);
    if (!s) return;
    if (patch.url !== undefined) s.url = patch.url;
    if (patch.title !== undefined) s.title = patch.title;
    if (patch.status !== undefined) s.status = patch.status;
    s.lastActivityAt = Date.now();
    this.persist(tabId);
  }

  setStatus(tabId: number, status: SessionStatus) {
    const s = this.sessions.get(tabId); if (!s) return;
    s.status = status; s.lastActivityAt = Date.now();
    if (s.currentTask) s.currentTask.status = status;
    this.persist(tabId);
  }

  pushMessage(tabId: number, msg: ChatMessage) {
    const s = this.sessions.get(tabId); if (!s) return;
    s.conversation.push(msg);
    if (s.conversation.length > 200) s.conversation = s.conversation.slice(-200);
    s.lastActivityAt = Date.now();
    this.persist(tabId);
  }

  setTask(tabId: number, task: TaskRuntime | undefined) {
    const s = this.sessions.get(tabId); if (!s) return;
    s.currentTask = task;
    s.status = task?.status ?? 'idle';
    s.lastActivityAt = Date.now();
    this.persist(tabId);
  }

  updateTask(tabId: number, fn: (t: TaskRuntime) => void) {
    const s = this.sessions.get(tabId); if (!s?.currentTask) return;
    fn(s.currentTask);
    s.status = s.currentTask.status;
    s.lastActivityAt = Date.now();
    this.persist(tabId);
  }

  setAbort(tabId: number, controller?: AbortController) {
    const s = this.sessions.get(tabId); if (!s) return; s.abortController = controller;
  }

  pushGeneralMessage(tabId: number, msg: ChatMessage) {
    const s = this.sessions.get(tabId); if (!s) return;
    s.generalChat = s.generalChat || { messages: [], includePage: true, busy: false };
    s.generalChat.messages.push(msg);
    if (s.generalChat.messages.length > 200) s.generalChat.messages = s.generalChat.messages.slice(-200);
    s.lastActivityAt = Date.now();
    this.persist(tabId);
  }
  setGeneralBusy(tabId: number, busy: boolean) {
    const s = this.sessions.get(tabId); if (!s) return;
    s.generalChat = s.generalChat || { messages: [], includePage: true, busy: false };
    s.generalChat.busy = busy;
    s.lastActivityAt = Date.now();
    this.persist(tabId);
  }
  setGeneralIncludePage(tabId: number, includePage: boolean) {
    const s = this.sessions.get(tabId); if (!s) return;
    s.generalChat = s.generalChat || { messages: [], includePage: true, busy: false };
    s.generalChat.includePage = includePage;
    s.lastActivityAt = Date.now();
    this.persist(tabId);
  }
  clearGeneralChat(tabId: number) {
    const s = this.sessions.get(tabId); if (!s) return;
    s.generalChat = { messages: [], includePage: s.generalChat?.includePage ?? true, busy: false };
    s.lastActivityAt = Date.now();
    this.persist(tabId);
  }

  abort(tabId: number) {
    const s = this.sessions.get(tabId);
    if (s?.abortController) { s.abortController.abort(); s.abortController = undefined; }
  }

  clearSession(tabId: number) {
    const s = this.sessions.get(tabId);
    if (s?.abortController) { try { s.abortController.abort(); } catch {} }
    this.sessions.delete(tabId);
    void removeSession(tabId);
  }

  handleTabClosed(tabId: number) { this.clearSession(tabId); }

  handlePanelClosed(tabId: number | undefined) {
    if (tabId === undefined) return;
    // PRD: when side panel closes, terminate that panel session and clear context.
    const s = this.sessions.get(tabId);
    if (!s) return;
    if (s.abortController) { try { s.abortController.abort(); } catch {} }
    this.sessions.delete(tabId);
    void removeSession(tabId);
  }

  private persist(tabId: number) {
    const s = this.sessions.get(tabId);
    if (s) void saveSession(s);
  }

  list() { return Array.from(this.sessions.values()); }
}

export const sessionManager = new SessionManager();









