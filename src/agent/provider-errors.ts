import { toErrorMessage } from '../shared/errors';
import { truncate } from '../shared/utils';

export function mapStatusCode(e: any): string {
  const status = e?.status || e?.response?.status;
  if (status === 401 || status === 403) return 'MODEL_AUTH_ERROR';
  if (status === 404) return 'MODEL_UNSUPPORTED_FEATURE';
  if (status === 429) return 'MODEL_RATE_LIMIT';
  if (status >= 500) return 'MODEL_UNAVAILABLE';
  if (/context|token/i.test(String(e?.message)) && /limit|exceed|length/i.test(String(e?.message))) return 'MODEL_CONTEXT_LIMIT';
  return 'MODEL_UNAVAILABLE';
}

export function friendlyProviderError(e: any): string {
  const status = e?.status || e?.response?.status;
  const msg = toErrorMessage(e).replace(/sk-[a-zA-Z0-9]+/g, 'sk-.');
  if (status === 401 || status === 403) return 'Model provider authentication failed (' + status + ').';
  if (status === 404) return 'Model or endpoint not found (404). Check Base URL and exact model name.';
  if (status === 429) return 'Model provider rate limit/quota error (429).';
  if (status >= 500) return 'Model provider server error (' + status + ').';
  if (/CORS|Failed to fetch|NetworkError/i.test(msg)) return 'Network/CORS error while calling the model provider.';
  return 'Model request failed: ' + truncate(msg, 240);
}

export function providerRecovery(e: any): string {
  const status = e?.status || e?.response?.status;
  if (status === 401 || status === 403) return 'Open Settings, verify API key/Base URL, then Test connection.';
  if (status === 404) return 'Open Settings and verify the exact model name and Base URL.';
  if (status === 429) return 'Wait and retry, or use another model/provider key.';
  if (/CORS|Failed to fetch|NetworkError/i.test(String(e?.message))) return 'Check provider CORS/browser access and Base URL. If needed, use a compatible local gateway endpoint.';
  return 'Check Settings, run Test connection, then retry.';
}
