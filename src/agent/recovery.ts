export function suggestAlternativeSource(request: string, currentUrl: string): { navigateTo?: string; reason: string } {
  const r = (request || '').toLowerCase();
  const u = (currentUrl || '').toLowerCase();

  const wantsYoutube = /\byoutube\b|\byt\b|video|playlist/.test(r);
  const wantsGithub = /\bgithub\b|repo|repository|issue|pull request|pr\b/.test(r);
  const wantsAmazon = /\bamazon\b/.test(r);

  if (wantsYoutube && !u.includes('youtube.com')) {
    return { navigateTo: 'https://www.youtube.com', reason: 'Request targets YouTube; navigate directly to YouTube instead of using an irrelevant page/search results.' };
  }
  if (wantsGithub && !u.includes('github.com')) {
    return { navigateTo: 'https://github.com', reason: 'Request targets GitHub; navigate directly to GitHub.' };
  }
  if (wantsAmazon && !u.includes('amazon.')) {
    return { navigateTo: 'https://www.amazon.com', reason: 'Request targets Amazon; navigate directly to Amazon.' };
  }
  if (u.includes('google.') && /\/search/.test(u)) {
    return { reason: 'Current Google results may be irrelevant. Refine the query to key terms, open a promising result, or go_back and try a different source.' };
  }
  return { reason: 'Try a different query, go_back, or navigate to a more relevant source.' };
}
