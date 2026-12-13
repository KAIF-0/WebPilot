import OpenAI from 'openai';
import type { ProviderSettings, ProviderTestResult } from '../shared/types';

function makeClient(p: ProviderSettings) {
  const baseURL = p.baseURL.trim().replace(/\/+$/, '');
  return new OpenAI({
    baseURL,
    apiKey: p.apiKey,
    dangerouslyAllowBrowser: true, // required for extension-side use; key never sent to content scripts/pages.
    timeout: p.requestTimeoutMs,
    maxRetries: 0,
  });
}

function hostOf(baseURL: string): string {
  try { return new URL(baseURL.trim()).hostname.toLowerCase(); } catch { return ''; }
}

// NVIDIA NIM (integrate.api.nvidia.com) models declare temperature with
// exclusiveMinimum: 0 and maximum: 1. Sending 0 (or >1) returns HTTP 400.
// Clamp into a safe, valid range so requests don't fail on parameter validation.
function effectiveTemperature(baseURL: string, temperature: number): number {
  const t = Number.isFinite(temperature) ? temperature : 0.2;
  if (hostOf(baseURL).endsWith('nvidia.com')) return Math.min(1, Math.max(0.01, t));
  return Math.min(2, Math.max(0, t));
}

export async function testProvider(p: ProviderSettings): Promise<ProviderTestResult> {
  const result: ProviderTestResult = {
    ok: false, baseURL: false, apiKey: false, model: false, chat: false, toolCalling: false, structuredOutput: false,
    message: '',
  };
  if (!p.baseURL?.trim()) return { ...result, message: 'Base URL is required.' };
  if (!p.apiKey?.trim()) return { ...result, message: 'API key is required.' };
  if (!p.model?.trim()) return { ...result, message: 'Model name is required. Enter the exact model ID.' };
  try { new URL(p.baseURL); result.baseURL = true; } catch { return { ...result, message: 'Base URL is not a valid URL.' }; }

  const client = makeClient(p);
  // 1) basic chat
  try {
    await client.chat.completions.create({
      model: p.model,
      messages: [{ role: 'user', content: 'Reply with the word ok.' }],
      max_tokens: 64,
      temperature: effectiveTemperature(p.baseURL, 0),
    });
    result.apiKey = true;
    result.model = true;
    // A 200 response means the endpoint accepts chat completions. Reasoning models
    // may spend the budget on hidden tokens and return empty content, so don't fail on that.
    result.chat = true;
  } catch (e: any) {
    return mapProviderError(e, result);
  }

  // 2) tool calling
  try {
    const r = await client.chat.completions.create({
      model: p.model,
      messages: [{ role: 'user', content: 'Call the ping tool with value "pong".' }],
      tools: [{ type: 'function', function: { name: 'ping', description: 'Ping', parameters: { type: 'object', properties: { value: { type: 'string' } }, required: ['value'] } } }],
      tool_choice: { type: 'function', function: { name: 'ping' } },
      max_tokens: 256,
      temperature: effectiveTemperature(p.baseURL, 0),
    });
    const tc = r.choices?.[0]?.message?.tool_calls?.[0];
    // openai SDK shapes tool_calls as array; some compat providers differ
    const name = (tc as any)?.function?.name;
    result.toolCalling = name === 'ping';
  } catch (e: any) {
    // tool calling unsupported - report but don't fail whole setup? PRD says required for full agent operation; treat as fail.
    result.toolCalling = false;
    result.message = `Connected, but tool calling failed: ${safeErr(e)}. WebPilot needs tool calling support for this model.`;
    result.ok = false;
    return result;
  }

  result.structuredOutput = true; // not strictly required; we validate ourselves
  result.ok = result.baseURL && result.apiKey && result.model && result.chat && result.toolCalling;
  result.message = result.ok ? 'Connection OK. Chat and tool calling verified.' : 'Connection incomplete.';
  return result;
}

export function mapProviderError(e: any, base: ProviderTestResult): ProviderTestResult {
  const status = e?.status || e?.response?.status;
  const msg = safeErr(e);
  if (status === 400) return { ...base, baseURL: true, message: `Bad request (400). The provider rejected the request parameters. For NVIDIA NIM endpoints temperature must be > 0 and <= 1. ${msg}`, details: msg };
  if (status === 401 || status === 403) return { ...base, baseURL: true, message: `Authentication failed (${status}). Check your API key.` , details: msg };
  if (status === 404) return { ...base, baseURL: true, apiKey: true, message: `Model or endpoint not found (404). Check Base URL and the exact model name.`, details: msg };
  if (status === 429) return { ...base, baseURL: true, apiKey: true, model: true, message: `Rate limited or quota exceeded (429). Try again later or check your plan.`, details: msg };
  if (status >= 500) return { ...base, baseURL: true, message: `Provider server error (${status}). Try again.`, details: msg };
  if (/ENOTFOUND|ECONNREFUSED|fetch failed|network/i.test(msg)) return { ...base, message: `Network error. Check Base URL and your connection. (${msg})` };
  if (/CORS/i.test(msg)) return { ...base, baseURL: true, message: `CORS/network error from browser. The provider may not allow browser requests. Try a provider endpoint that allows browser access, or a local gateway.` , details: msg };
  if (/context|token/i.test(msg) && /length|limit|exceed/i.test(msg)) return { ...base, baseURL: true, apiKey: true, model: true, chat: false, message: `Context/token limit error: ${msg}` };
  return { ...base, baseURL: base.baseURL || true, message: `Provider error: ${msg}`, details: msg };
}

function safeErr(e: any): string {
  const m = e?.message || String(e);
  return m.replace(/sk-[a-zA-Z0-9]+/g, 'sk-…').slice(0, 500);
}

export type ChatMessageIn = { role: 'system'|'user'|'assistant'|'tool'; content: string; tool_call_id?: string; tool_calls?: any[]; name?: string };
export type ToolDef = { name: string; description: string; parameters: any };

export async function completeWithTools(args: {
  provider: ProviderSettings;
  messages: ChatMessageIn[];
  tools: ToolDef[];
  signal?: AbortSignal;
  maxTokens?: number;
}): Promise<{ text: string; toolCalls: { id: string; name: string; arguments: string }[]; usage?: any; raw: any }> {
  const client = makeClient(args.provider);
  const r = await client.chat.completions.create({
    model: args.provider.model,
    messages: args.messages as any,
    tools: args.tools.map(t => ({ type: 'function' as const, function: { name: t.name, description: t.description, parameters: t.parameters } })),
    tool_choice: 'auto',
    temperature: effectiveTemperature(args.provider.baseURL, args.provider.temperature),
    max_tokens: args.maxTokens ?? args.provider.maxOutputTokens,
  }, { signal: args.signal });
  const choice = r.choices?.[0];
  const msg = choice?.message;
  const toolCalls = (msg?.tool_calls || []).map((tc: any) => ({
    id: tc.id || uidLike(),
    name: tc.function?.name || '',
    arguments: tc.function?.arguments || '{}',
  }));
  return { text: msg?.content || '', toolCalls, usage: (r as any).usage, raw: r };
}

export async function completeText(args: {
  provider: ProviderSettings;
  messages: ChatMessageIn[];
  signal?: AbortSignal;
  maxTokens?: number;
}): Promise<{ text: string; usage?: any }> {
  const client = makeClient(args.provider);
  const r = await client.chat.completions.create({
    model: args.provider.model,
    messages: args.messages as any,
    temperature: effectiveTemperature(args.provider.baseURL, args.provider.temperature),
    max_tokens: args.maxTokens ?? args.provider.maxOutputTokens,
  }, { signal: args.signal });
  const text = r.choices?.[0]?.message?.content || '';
  return { text, usage: (r as any).usage };
}

function uidLike() { return 'call_' + Math.random().toString(36).slice(2); }

