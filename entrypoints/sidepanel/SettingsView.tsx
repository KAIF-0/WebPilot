import React from 'react';
import type { Settings } from '../../src/shared/types';
import { DEFAULT_SETTINGS } from '../../src/shared/constants/defaults';

export function SettingsView(props: {
  settings: Settings;
  setSettings: (s: Settings) => void;
  onSave: () => void;
  onTest: () => void;
  onClear: () => void;
  saving: boolean;
  testResult: any;
}) {
  const { settings: s, setSettings } = props;
  const p = s.provider;
  const a = s.agent;
  const setP = (patch: Partial<Settings['provider']>) => setSettings({ ...s, provider: { ...p, ...patch } });
  const setA = (patch: Partial<Settings['agent']>) => setSettings({ ...s, agent: { ...a, ...patch } });
  const setApp = (patch: Partial<Settings['appearance']>) => setSettings({ ...s, appearance: { ...s.appearance, ...patch } });
  const canTest = !!p.baseURL.trim() && !!p.apiKey.trim() && !!p.model.trim();

  return (
    <div className="settings">
      <div className="section">
        <h3>Model provider</h3>
        <div className="help" style={{marginBottom:10}}>Required before use. WebPilot sends page context to your configured OpenAI-compatible endpoint. Your key stays in local extension storage and is never sent to page scripts.</div>
        <div className="field">
          <label>Base URL *</label>
          <input value={p.baseURL} onChange={e => setP({ baseURL: e.target.value })} placeholder="https://api.openai.com/v1" />
        </div>
        <div className="field">
          <label>API key *</label>
          <input type="password" value={p.apiKey} onChange={e => setP({ apiKey: e.target.value })} placeholder="sk-..." />
        </div>
        <div className="field">
          <label>Model name * (exact model ID)</label>
          <input value={p.model} onChange={e => setP({ model: e.target.value })} placeholder="gpt-4.1-mini / your-model-id" />
          <div className="help">Required. WebPilot will not guess or default this.</div>
        </div>
        <div className="row">
          <div className="field">
            <label>Temperature</label>
            <input type="number" min={0} max={2} step={0.1} value={p.temperature} onChange={e => setP({ temperature: Number(e.target.value) })} />
          </div>
          <div className="field">
            <label>Max output tokens</label>
            <input type="number" min={256} max={8000} step={1} value={p.maxOutputTokens} onChange={e => setP({ maxOutputTokens: Number(e.target.value) })} />
          </div>
        </div>
        <div className="field">
          <label>Request timeout (ms)</label>
          <input type="number" min={5000} max={120000} step={1000} value={p.requestTimeoutMs} onChange={e => setP({ requestTimeoutMs: Number(e.target.value) })} />
        </div>
        <div style={{display:'flex', gap:8, flexWrap:'wrap'}}>
          <button className="btn" onClick={props.onSave} disabled={props.saving}>Save settings</button>
          <button className="btn primary" onClick={props.onTest} disabled={props.saving || !canTest}>{props.saving ? 'Testing...' : 'Test connection'}</button>
          <button className="btn" onClick={props.onClear} disabled={props.saving}>Clear settings</button>
        </div>
        {!canTest && <div className="help" style={{marginTop:8}}>Enter Base URL, API key, and model name to enable Test connection.</div>}
        {props.testResult && (
          <div style={{marginTop:10}} className={props.testResult.ok ? 'successText' : 'errorText'}>
            {props.testResult.message}
            <pre className="debugPre" style={{marginTop:8}}>{JSON.stringify(props.testResult, null, 2)}</pre>
          </div>
        )}
      </div>

      <div className="section">
        <h3>Agent behavior</h3>
        <div className="row">
          <div className="field"><label>Max actions / task</label><input type="number" value={a.maxActionsPerTask} onChange={e=>setA({maxActionsPerTask:Number(e.target.value)})} /></div>
          <div className="field"><label>Max planning turns</label><input type="number" value={a.maxPlanningTurns} onChange={e=>setA({maxPlanningTurns:Number(e.target.value)})} /></div>
        </div>
        <div className="row">
          <div className="field"><label>Max retries / action</label><input type="number" value={a.maxRetriesPerAction} onChange={e=>setA({maxRetriesPerAction:Number(e.target.value)})} /></div>
          <div className="field"><label>Max scroll actions</label><input type="number" value={a.maxScrollActions} onChange={e=>setA({maxScrollActions:Number(e.target.value)})} /></div>
        </div>
        <div className="row">
          <div className="field"><label>Task timeout (ms)</label><input type="number" value={a.maxTaskDurationMs} onChange={e=>setA({maxTaskDurationMs:Number(e.target.value)})} /></div>
          <div className="field"><label>Max snapshot chars</label><input type="number" value={a.maxSnapshotChars} onChange={e=>setA({maxSnapshotChars:Number(e.target.value)})} /></div>
        </div>
        <div className="field">
          <label style={{display:'flex', gap:8, alignItems:'center', color:'var(--text)'}}>
            <input type="checkbox" checked={a.askBeforeConsequentialActions} onChange={e=>setA({askBeforeConsequentialActions:e.target.checked})} />
            Ask before consequential actions (recommended)
          </label>
        </div>
      </div>

      <div className="section">
        <h3>Appearance</h3>
        <div className="field">
          <label>Theme</label>
          <select value={s.appearance.theme} onChange={e=>setApp({theme: e.target.value as any})}>
            <option value="light">Light</option>
            <option value="dark">Dark</option>
            <option value="system">System</option>
          </select>
        </div>
      </div>

      <div className="section" style={{borderBottom:'none'}}>
        <h3>Privacy</h3>
        <div className="help">WebPilot stores provider settings locally in chrome.storage.local. Chat/task context is ephemeral per-tab and is cleared when the side panel closes or tab closes. No permanent chat history is stored.</div>
      </div>
    </div>
  );
}
