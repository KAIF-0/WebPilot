import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { Settings, TabSession } from '../../src/shared/types';
import { DEFAULT_SETTINGS } from '../../src/shared/constants/defaults';
import { SettingsView } from './SettingsView';

type View = 'chat' | 'settings';

function cx(...parts: Array<string | false | undefined>) { return parts.filter(Boolean).join(' '); }

async function send<T = any>(msg: any): Promise<T> {
  return await chrome.runtime.sendMessage(msg) as T;
}

async function getActiveTabId(): Promise<number | undefined> {
  // In side panel, active tab of current window
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab?.id;
}

export default function App() {
  const [view, setView] = useState<View>('chat');
  // preserve current tab session in UI; clear only on explicit clear/panel close
  const [tabId, setTabId] = useState<number | undefined>();
  const [session, setSession] = useState<TabSession | null>(null);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<any>(null);
  const [savingSettings, setSavingSettings] = useState(false);
  const [answer, setAnswer] = useState('');
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const portRef = useRef<chrome.runtime.Port | null>(null);
  const tabIdRef = useRef<number | undefined>(undefined);

  const status = session?.status || 'idle';
  const task = session?.currentTask;
  const canSend = !!tabId && !!settings.setupComplete && !busy && !['planning','executing','inspecting','verifying'].includes(status) && !task?.pendingQuestion && !task?.pendingApproval;
  const canStartNew = !!tabId && !!settings.setupComplete && !busy && !['planning','executing','inspecting','verifying','waiting_for_user','paused'].includes(status);
  const isRunning = ['planning','executing','inspecting','verifying','waiting_for_user','paused'].includes(status);

  useEffect(() => { document.documentElement.dataset.theme = settings.appearance.theme; }, [settings.appearance.theme]);

  useEffect(() => {
    (async () => {
      try {
        const id = await getActiveTabId();
        setTabId(id);
        tabIdRef.current = id;
        const sRes = await send({ type: 'GET_SETTINGS' });
        if (sRes?.settings) setSettings(sRes.settings);
        if (id) {
          // connect port for lifecycle cleanup
          const port = chrome.runtime.connect({ name: 'webpilot-panel' });
          portRef.current = port;
          port.postMessage({ tabId: id, kind: 'hello' });
          const hello = await send({ type: 'PANEL_HELLO', tabId: id });
          if (hello?.session) setSession(hello.session);
        }
        setView(sRes?.settings?.setupComplete ? 'chat' : 'settings');
      } catch (e: any) {
        setError(String(e?.message || e));
      } finally { setLoading(false); }
    })();
    const onMsg = (msg: any) => {
      if (msg?.type === 'SESSION_UPDATED' && typeof msg.tabId === 'number') {
        // refresh if same tab
        setTabId((current) => {
          if (current && msg.tabId === current) void refreshSession(current);
          return current;
        });
      }
    };
    chrome.runtime.onMessage.addListener(onMsg);
    const onActivated = async () => {
      const id = await getActiveTabId();
      setTabId(id);
      tabIdRef.current = id;
      if (id) {
        portRef.current?.postMessage({ tabId: id, kind: 'tab-changed' });
        await refreshSession(id);
      }
    };
    chrome.tabs.onActivated.addListener(onActivated);
    const onBeforeUnload = () => {
      const id = tabIdRef.current;
      if (id) { try { chrome.runtime.sendMessage({ type: 'PANEL_CLOSING', tabId: id }); } catch {} }
      try { portRef.current?.disconnect(); } catch {}
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      chrome.runtime.onMessage.removeListener(onMsg);
      chrome.tabs.onActivated.removeListener(onActivated);
      window.removeEventListener('beforeunload', onBeforeUnload);
      onBeforeUnload();
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => { messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [session?.conversation?.length, task?.status]);

  async function refreshSession(id: number) {
    const res = await send({ type: 'GET_SESSION', tabId: id });
    if (res?.session) setSession(res.session);
  }

  async function handleSend() {
    if (!tabId || !input.trim() || !canStartNew) return;
    const text = input.trim();
    const lower = text.toLowerCase();
    const taskStatus = session?.currentTask?.status;
    const shouldContinue = !!session?.currentTask && ['completed','failed','cancelled','unsupported'].includes(String(taskStatus)) &&
      /^(continue|resume|go ahead|yes|y|ok|okay|do it|proceed|same task|keep going|try again|submit|send|click submit|you can submit|uploaded)\b/.test(lower);
    setBusy(true); setError(null);
    try {
      const res = shouldContinue
        ? await send({ type: 'START_TASK', tabId, instruction: "Continue the previous task for this same tab. User said: \"" + text + "\".\nPrevious task instruction: \"" + (session?.currentTask?.instruction || '') + "\".\nUse the existing page/context and continue from where it stopped. Ask if anything important is missing." })
        : await send({ type: 'START_TASK', tabId, instruction: text });
      if (!res?.ok) setError(res?.error || 'Failed to start task.');
      setInput('');
      await refreshSession(tabId);
    } catch (e: any) { setError(String(e?.message || e)); }
    finally { setBusy(false); }
  }

  async function handleCancel() { if (!tabId) return; await send({ type: 'CANCEL_TASK', tabId }); await refreshSession(tabId); }
  async function handlePause() { if (!tabId) return; await send({ type: 'PAUSE_TASK', tabId }); await refreshSession(tabId); }
  async function handleResume() { if (!tabId) return; await send({ type: 'RESUME_TASK', tabId }); await refreshSession(tabId); }
  async function handleClearSession() { if (!tabId) return; await send({ type: 'CLEAR_SESSION', tabId }); await refreshSession(tabId); }

  async function submitAnswer() {
    if (!tabId || !task?.pendingQuestion || !answer.trim()) return;
    await send({ type: 'ANSWER_QUESTION', tabId, questionId: task.pendingQuestion.id, answer: answer.trim() });
    setAnswer('');
    await refreshSession(tabId);
  }
  async function decideApproval(approved: boolean) {
    if (!tabId || !task?.pendingApproval) return;
    await send({ type: 'APPROVAL_DECISION', tabId, approvalId: task.pendingApproval.id, approved });
    await refreshSession(tabId);
  }

  async function saveSettings(next: Settings) {
    setSavingSettings(true); setError(null);
    try {
      const res = await send({ type: 'SAVE_SETTINGS', settings: next });
      if (res?.settings) setSettings(res.settings);
      setTestResult(null);
    } catch (e: any) { setError(String(e?.message || e)); }
    finally { setSavingSettings(false); }
  }

  async function testConnection() {
    setSavingSettings(true); setError(null); setTestResult(null);
    try {
      const res = await send({ type: 'TEST_PROVIDER', settings });
      setTestResult(res?.result || res);
      if (res?.settings) setSettings(res.settings);
      if (res?.result?.ok) { /* stay on settings to show result */ }
    } catch (e: any) { setError(String(e?.message || e)); }
    finally { setSavingSettings(false); }
  }

  async function clearSettings() {
    await send({ type: 'CLEAR_SETTINGS' });
    const res = await send({ type: 'GET_SETTINGS' });
    if (res?.settings) setSettings(res.settings);
    setTestResult(null);
  }

  const host = (() => { try { return session?.url ? new URL(session.url).host : ''; } catch { return ''; } })();
  const statusLabel = {
    idle: 'Idle', inspecting: 'Inspecting', planning: 'Planning', waiting_for_user: 'Waiting for you',
    executing: 'Executing', verifying: 'Verifying', paused: 'Paused', completed: 'Completed',
    failed: 'Failed', unsupported: 'Unsupported', cancelled: 'Cancelled'
  }[status] || status;
  const statusTone = status === 'completed' ? 'ok' : status === 'failed' || status === 'unsupported' ? 'err' : status === 'waiting_for_user' || status === 'paused' ? 'warn' : status === 'idle' ? '' : 'accent';

  if (loading) return <div className="app"><div className="header"><div className="brand"><span className="brandDot"/>WebPilot</div></div><div className="empty"><p>Loading…</p></div></div>;

  return (
    <div className="app">
      <div className="header">
        <div className="headerTop">
          <div className="brand"><span className="brandDot"/>WebPilot</div>
          <div style={{display:'flex', gap:6}}>
            <button className={cx('btn small', view==='chat' ? 'primary' : 'ghost')} onClick={() => setView('chat')}>Chat</button>
            <button className={cx('btn small', view==='settings' ? 'primary' : 'ghost')} onClick={() => setView('settings')}>Settings</button>
          </div>
        </div>
        <div className="statusRow">
          <span className={cx('pill', statusTone)}>{statusLabel}</span>
          <span className="subtle" title={session?.url || ''}>{host || 'No tab'}{session?.title ? ` · ${truncate(session.title, 36)}` : ''}</span>
        </div>
      </div>

      {error && <div className="banner err">{error}</div>}
      {!settings.setupComplete && view === 'chat' && (
        <div className="banner">Setup required. Enter Base URL, API key, and exact model name in Settings, then run Test connection.</div>
      )}

      {view === 'settings' ? (
        <SettingsView
          settings={settings}
          setSettings={setSettings}
          onSave={() => saveSettings(settings)}
          onTest={testConnection}
          onClear={clearSettings}
          saving={savingSettings}
          testResult={testResult}
        />
      ) : (
        <>
          <div className="main">
            <div className="messages">
              {(!session?.conversation?.length) ? (
                <div className="empty">
                  <h2>WebPilot</h2>
                  <p>Tell me what to do on this page. I’ll inspect it, act step by step, and ask before risky actions.</p>
                  <div className="examples">
                    {[
                      'Fill this form using the details I provide. Ask me about anything missing before you start.',
                      'Find the pricing section on this page and summarize the plans.',
                      'Extract all visible links related to internships from this feed.',
                    ].map((ex) => (
                      <button key={ex} className="example" onClick={() => setInput(ex)}>{ex}</button>
                    ))}
                  </div>
                </div>
              ) : (
                session.conversation.map((m) => (
                  <div key={m.id} className={cx('msg', m.role === 'user' ? 'user' : 'assistant', m.meta?.kind === 'status' && 'status', m.meta?.kind === 'error' && 'error')}>
                    {m.meta?.kind === 'error' && <span className="meta">Issue</span>}
                    {m.meta?.kind === 'question' && <span className="meta">Question</span>}
                    {m.meta?.kind === 'approval' && <span className="meta">Approval</span>}
                    {m.content}
                  </div>
                ))
              )}
              <div ref={messagesEndRef} />
            </div>
          </div>

          {task?.pendingApproval && (
            <div className="approvalCard">
              <div className="title">Approval required</div>
              <div className="body"><strong>{task.pendingApproval.actionName}</strong>{task.pendingApproval.target ? `\nTarget: ${task.pendingApproval.target}` : ''}{`\n${task.pendingApproval.reason}`}</div>
              <div className="row">
                <button className="btn primary" onClick={() => decideApproval(true)}>Approve</button>
                <button className="btn" onClick={() => decideApproval(false)}>Reject</button>
              </div>
            </div>
          )}

          {task?.pendingQuestion && (
            <div className="panel">
              <div className="panelTitle">WebPilot needs your answer</div>
              <div className="subtle" style={{marginBottom:8}}>{task.pendingQuestion.reason || 'Answer to continue the task.'}</div>
              <div className="composerRow">
                <textarea className="input" rows={2} value={answer} onChange={e => setAnswer(e.target.value)} placeholder={task.pendingQuestion.expectedFormat || 'Type your answer...'} />
                <button className="btn primary" onClick={submitAnswer} disabled={!answer.trim()}>Send</button>
              </div>
            </div>
          )}

          <div className="composer">
            <div className="composerRow">
              <textarea
                className="input"
                rows={2}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder={!settings.setupComplete ? 'Complete setup in Settings first...' : (isRunning ? 'Task is running… use Stop/Pause or answer above.' : 'Describe what to do on this page...')}
                disabled={!settings.setupComplete || !!task?.pendingQuestion || !!task?.pendingApproval}
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void handleSend(); } }}
              />
              <button className="btn primary" onClick={handleSend} disabled={!canStartNew || !input.trim()}>{busy ? '...' : 'Send'}</button>
            </div>
            <div className="toolbar">
              <div className="toolbarLeft">
                {isRunning ? (
                  <>
                    <button className="btn small" onClick={handleCancel}>Stop</button>
                    {status === 'paused' ? (
                      <button className="btn small" onClick={handleResume}>Resume</button>
                    ) : (
                      <button className="btn small" onClick={handlePause} disabled={status === 'waiting_for_user'}>Pause</button>
                    )}
                  </>
                ) : (
                  <button className="btn small" onClick={handleClearSession}>Clear session</button>
                )}
              </div>
              <span className="subtle">{tabId ? `Tab ${tabId}` : ''}</span>
            </div>
          </div>

          {task?.lastError && (
            <details className="debug">
              <summary>Last issue details</summary>
              <pre className="debugPre">{JSON.stringify(task.lastError, null, 2)}</pre>
            </details>
          )}
        </>
      )}
    </div>
  );
}

function truncate(s: string, n: number) { return s.length > n ? s.slice(0, n - 1) + '…' : s; }













