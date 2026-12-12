import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { Settings, TabSession } from '../../src/shared/types';
import { DEFAULT_SETTINGS } from '../../src/shared/constants/defaults';
import { SettingsView } from './SettingsView';

type View = 'agent' | 'chat' | 'settings';

function cx(...parts: Array<string | false | undefined>) { return parts.filter(Boolean).join(' '); }
async function send<T = any>(msg: any): Promise<T> { return await chrome.runtime.sendMessage(msg) as T; }
async function getActiveTabId(): Promise<number | undefined> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab?.id;
}


type MsgBlock =
  | { type: 'text'; value: string }
  | { type: 'code'; lang?: string; value: string };

function splitContent(content: string): MsgBlock[] {
  const blocks: MsgBlock[] = [];
  const re = /```([a-zA-Z0-9_+\-]*)\n?([\s\S]*?)```/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(content)) !== null) {
    if (m.index > last) blocks.push({ type: 'text', value: content.slice(last, m.index) });
    const lang = (m[1] || '').trim() || undefined;
    const code = (m[2] ?? '').replace(/\n$/, '');
    blocks.push({ type: 'code', lang, value: code });
    last = m.index + m[0].length;
  }
  if (last < content.length) blocks.push({ type: 'text', value: content.slice(last) });
  return blocks.length ? blocks : [{ type: 'text', value: content }];
}

function InlineCodeText({ text }: { text: string }) {
  const parts = text.split(/(`[^`\n]+`)/g);
  return (
    <>
      {parts.map((p, i) => {
        const m = p.match(/^`([^`\n]+)`$/);
        if (m) return <code key={i} className="inlineCode">{m[1]}</code>;
        return <React.Fragment key={i}>{p}</React.Fragment>;
      })}
    </>
  );
}

function MessageContent({ content }: { content: string }) {
  const blocks = useMemo(() => splitContent(content || ''), [content]);
  const copy = async (value: string) => { try { await navigator.clipboard.writeText(value); } catch {} };
  return (
    <div className="msgContent">
      {blocks.map((b, i) => b.type === 'code' ? (
        <div key={i} className="codeBlock">
          <div className="codeHeader">
            <span className="codeLang">{b.lang || 'code'}</span>
            <button type="button" className="codeCopy" onClick={() => void copy(b.value)} title="Copy code">Copy</button>
          </div>
          <pre><code>{b.value}</code></pre>
        </div>
      ) : (
        <div key={i} className="msgText"><InlineCodeText text={b.value} /></div>
      ))}
    </div>
  );
}
function truncate(s: string, n: number) { return s.length > n ? s.slice(0, n - 1) + '...' : s; }

export default function App() {
  const [view, setView] = useState<View>('agent');
  const [tabId, setTabId] = useState<number | undefined>();
  const [session, setSession] = useState<TabSession | null>(null);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [input, setInput] = useState('');
  const [chatInput, setChatInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<any>(null);
  const [savingSettings, setSavingSettings] = useState(false);
  const [answer, setAnswer] = useState('');
  const [includePage, setIncludePage] = useState(true);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const portRef = useRef<chrome.runtime.Port | null>(null);
  const tabIdRef = useRef<number | undefined>(undefined);

  const status = session?.status || 'idle';
  const task = session?.currentTask;
  const canStartNew = !!tabId && !!settings.setupComplete && !busy && !['planning','executing','inspecting','verifying','waiting_for_user','paused'].includes(status);
  const isRunning = ['planning','executing','inspecting','verifying','waiting_for_user','paused'].includes(status);
  const generalBusy = !!session?.generalChat?.busy;
  const generalMessages = session?.generalChat?.messages || [];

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
          const port = chrome.runtime.connect({ name: 'webpilot-panel' });
          portRef.current = port;
          port.postMessage({ tabId: id, kind: 'hello' });
          const hello = await send({ type: 'PANEL_HELLO', tabId: id });
          if (hello?.session) {
            setSession(hello.session);
            if (typeof hello.session?.generalChat?.includePage === 'boolean') setIncludePage(hello.session.generalChat.includePage);
          }
        }
        setView(sRes?.settings?.setupComplete ? 'agent' : 'settings');
      } catch (e: any) {
        setError(String(e?.message || e));
      } finally { setLoading(false); }
    })();
    const onMsg = (msg: any) => {
      if (msg?.type === 'SESSION_UPDATED' && typeof msg.tabId === 'number') {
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

  useEffect(() => { messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [session?.conversation?.length, task?.status, generalMessages.length, view]);

  async function refreshSession(id: number) {
    const res = await send({ type: 'GET_SESSION', tabId: id });
    if (res?.session) {
      setSession(res.session);
      if (typeof res.session?.generalChat?.includePage === 'boolean') setIncludePage(res.session.generalChat.includePage);
    }
  }

  async function handleSend() {
    if (!tabId || !input.trim() || !canStartNew) return;
    const text = input.trim();
    const lower = text.toLowerCase();
    const taskStatus = session?.currentTask?.status;
    const shouldContinue = !!session?.currentTask && ['completed','failed','cancelled','unsupported'].includes(String(taskStatus)) &&
      /^(continue|resume|go ahead|yes|y|ok|okay|do it|proceed|same task|keep going|try again|submit|send|click submit|you can submit|uploaded)/.test(lower);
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

  async function handleClearGeneralChat() { if (!tabId) return; await send({ type: 'GENERAL_CHAT_CLEAR', tabId }); await refreshSession(tabId); }
  async function handleSendGeneral() {
    if (!tabId || !chatInput.trim() || generalBusy) return;
    const text = chatInput.trim();
    setChatInput('');
    setError(null);
    try {
      const res = await send({ type: 'GENERAL_CHAT_SEND', tabId, message: text, includePage });
      if (!res?.ok) setError(res?.error || 'Failed to send message.');
      await refreshSession(tabId);
    } catch (e: any) { setError(String(e?.message || e)); }
  }
  async function toggleIncludePage(v: boolean) {
    setIncludePage(v);
    if (tabId) { await send({ type: 'GENERAL_CHAT_SET_INCLUDE_PAGE', tabId, includePage: v }); }
  }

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
  const statusLabel: Record<string, string> = { idle: 'Idle', inspecting: 'Inspecting', planning: 'Planning', waiting_for_user: 'Waiting for you', executing: 'Executing', verifying: 'Verifying', paused: 'Paused', completed: 'Completed', failed: 'Failed', unsupported: 'Unsupported', cancelled: 'Cancelled' };
  const statusTone = status === 'completed' ? 'ok' : status === 'failed' || status === 'unsupported' ? 'err' : status === 'waiting_for_user' || status === 'paused' ? 'warn' : status === 'idle' ? '' : 'accent';

  if (loading) return <div className="app"><div className="header"><div className="brand"><span className="brandDot"/>WebPilot</div></div><div className="empty"><p>Loading...</p></div></div>;

  return (
    <div className="app">
      <div className="header">
        <div className="headerTop">
          <div className="brand"><span className="brandDot"/>WebPilot</div>
          <div style={{display:'flex', gap:6}}>
            <button className={cx('btn small', view==='agent' ? 'primary' : 'ghost')} onClick={() => setView('agent')}>Agent</button>
            <button className={cx('btn small', view==='chat' ? 'primary' : 'ghost')} onClick={() => setView('chat')}>Chat</button>
            <button className={cx('btn small', view==='settings' ? 'primary' : 'ghost')} onClick={() => setView('settings')}>Settings</button>
          </div>
        </div>
        <div className="statusRow">
          <span className={cx('pill', statusTone)}>{statusLabel[status] || status}</span>
          <span className="subtle" title={session?.url || ''}>{host || 'No tab'}{session?.title ? ` · ${truncate(session.title, 36)}` : ''}</span>
        </div>
      </div>

      {error && <div className="banner err">{error}</div>}
      {!settings.setupComplete && view !== 'settings' && (
        <div className="banner">Setup required. Enter Base URL, API key, and exact model name in Settings, then run Test connection.</div>
      )}

      {view === 'settings' ? (
        <SettingsView settings={settings} setSettings={setSettings} onSave={() => saveSettings(settings)} onTest={testConnection} onClear={clearSettings} saving={savingSettings} testResult={testResult} />
      ) : view === 'chat' ? (
        <>
          <div className="main">
            <div className="messages">
              {session?.currentTask?.agentState && (
                <div className="msg assistant status" style={{marginBottom:8}}>
                  <span className="meta">Plan</span>
                  <div style={{fontSize:12, lineHeight:1.5}}>
                    <div><strong>Intent:</strong> {session.currentTask.agentState.intent?.type || 'unknown'} ({(session.currentTask.agentState.intent?.confidence ?? 0).toFixed(2)}) · <strong>Plan v</strong>{session.currentTask.agentState.planVersion || 1} · <strong>Actions</strong> {session.currentTask.agentState.executionBudget?.actionsUsed ?? session.currentTask.actionsUsed}/{session.currentTask.agentState.executionBudget?.maxActions ?? '?'}</div>
                    {session.currentTask.plan?.length ? <div style={{marginTop:4, opacity:.9}}>{session.currentTask.plan.slice(0,6).map((p,i)=> (i+1) + '. ' + p.description + ' [' + p.status + ']').join(' | ')}</div> : null}
                  </div>
                </div>
              )}
              {(!session?.conversation?.length) ? (
                <div className="empty">
                  <h2>WebPilot</h2>
                  <p>Tell me what to do on this page. I'll inspect it, act step by step, and ask before risky actions.</p>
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
                    <MessageContent content={m.content} />
                  </div>
                ))
              )}
              <div ref={messagesEndRef} />
            </div>
          </div>
          <div className="composer">
            <div className="composerRow">
              <textarea className="input" rows={2} value={chatInput} onChange={(e) => setChatInput(e.target.value)} placeholder={!settings.setupComplete ? 'Complete setup in Settings first...' : (includePage ? 'Ask anything about this page or in general...' : 'Ask anything...')} disabled={!settings.setupComplete || generalBusy} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void handleSendGeneral(); } }} />
              <button className="btn primary" onClick={handleSendGeneral} disabled={!settings.setupComplete || generalBusy || !chatInput.trim()}>{generalBusy ? '...' : 'Send'}</button>
            </div>
            <div className="toolbar">
              <div className="toolbarLeft">
                <label className="subtle" style={{display:'flex', alignItems:'center', gap:6, cursor:'pointer'}}>
                  <input type="checkbox" checked={includePage} onChange={(e) => void toggleIncludePage(e.target.checked)} />
                  Include current page
                </label>
                <button className="btn small" onClick={handleClearGeneralChat}>Clear chat</button>
              </div>
              <span className="subtle">{tabId ? `Tab ${tabId}` : ''}</span>
            </div>
          </div>
        </>
      ) : (
        <>
          <div className="main">
            <div className="messages">
              {session?.currentTask?.agentState && (
                <div className="msg assistant status" style={{marginBottom:8}}>
                  <span className="meta">Plan / Activity</span>
                  <div style={{fontSize:12, lineHeight:1.5}}>
                    <div><strong>Goal:</strong> {session.currentTask.instruction}</div>
                    <div><strong>Intent:</strong> {session.currentTask.agentState.intent?.type || 'unknown'} ({(session.currentTask.agentState.intent?.confidence ?? 0).toFixed(2)}) | <strong>Plan v</strong>{session.currentTask.agentState.planVersion || 1} | <strong>Actions</strong> {session.currentTask.agentState.executionBudget?.actionsUsed ?? session.currentTask.actionsUsed}/{session.currentTask.agentState.executionBudget?.maxActions ?? '?'}</div>
                    {session.currentTask.plan?.length ? <div style={{marginTop:4}}><strong>Steps:</strong> {session.currentTask.plan.slice(0,8).map((p,i)=> (i+1)+'. '+p.description+' ['+p.status+']').join(' | ')}</div> : null}
                    {session.currentTask.agentState.lastObservation ? <div style={{marginTop:4}}><strong>Last observation:</strong> {session.currentTask.agentState.lastObservation}</div> : null}
                    {session.currentTask.agentState.findings?.length ? <div style={{marginTop:4}}><strong>Findings:</strong> {session.currentTask.agentState.findings.slice(-4).map(f => '['+f.status+'] '+String((f as any).key||f.objectiveId||'finding')+': '+String(f.value).slice(0,90)).join(' || ')}</div> : null}
                    {session.currentTask.agentState.decisions?.length ? <div style={{marginTop:4, opacity:.9}}><strong>Recent decisions:</strong> {session.currentTask.agentState.decisions.slice(-4).map(d=>d.decision+': '+d.reason).join(' -> ')}</div> : null}
                  </div>
                </div>
              )}
              {(!session?.conversation?.length) ? (
                <div className="empty">
                  <h2>WebPilot</h2>
                  <p>Tell me what to do on this page. I'll inspect it, act step by step, and ask before risky actions.</p>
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
                    <MessageContent content={m.content} />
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
              <textarea className="input" rows={2} value={input} onChange={(e) => setInput(e.target.value)} placeholder={!settings.setupComplete ? 'Complete setup in Settings first...' : (isRunning ? 'Task is running. Use Stop/Pause or answer above.' : 'Describe what to do on this page...')} disabled={!settings.setupComplete || !!task?.pendingQuestion || !!task?.pendingApproval} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void handleSend(); } }} />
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
