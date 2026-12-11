export function uid(prefix = 'id'): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export function clamp(n: number, min: number, max: number): number { return Math.min(max, Math.max(min, n)); }

export function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  return text.slice(0, Math.max(0, max - 1)) + '…';
}

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException('Aborted', 'AbortError'));
    const t = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, ms);
    const onAbort = () => { clearTimeout(t); reject(new DOMException('Aborted', 'AbortError')); };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export function redactSecrets(text: string): string {
  return text
    .replace(/(sk-[a-zA-Z0-9]{8})[a-zA-Z0-9]+/g, '$1…')
    .replace(/(Bearer\s+)[^\s"']+/gi, '$1[redacted]');
}

export function summarizeForLog(value: unknown, max = 500): string {
  try {
    const s = typeof value === 'string' ? value : JSON.stringify(value);
    return truncate(redactSecrets(s), max);
  } catch { return '[unserializable]'; }
}

export function hostFromUrl(url?: string): string {
  if (!url) return '';
  try { return new URL(url).host; } catch { return ''; }
}

export function isRestrictedUrl(url?: string): boolean {
  if (!url) return true;
  return /^(chrome|edge|about|chrome-extension|moz-extension|devtools):/i.test(url) || url.startsWith('https://chrome.google.com/webstore');
}
