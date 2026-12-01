import { isPageUrl, normalizeUrl } from './core.mjs';

// Only navigation destinations, never executable/file/credential-bearing URLs.
export function navigationIntent(value) {
  const text = String(value || '').trim();
  if (!text || text.length > 8192 || text.startsWith('>')) return null;
  if (/^[a-z][a-z\d+.-]*:/i.test(text) && !/^https?:\/\//i.test(text) && !/^(?:localhost|[^\s/:]+\.[^\s/:]+):\d+(?:[/?#]|$)/i.test(text)) return { type: 'blocked', text };
  let candidate = text;
  if (!/^https?:\/\//i.test(candidate)) {
    if (/\s/.test(candidate) || !/^(?:localhost(?::\d+)?|\[[\da-f:]+\](?::\d+)?|[^\s/:]+\.[^\s/:]+(?::\d+)?)(?:[/?#]|$)/i.test(candidate)) return { type: 'web-search', text };
    candidate = (/^(localhost|127\.|\[::1\])/i.test(candidate) ? 'http://' : 'https://') + candidate;
  }
  try {
    const url = new URL(candidate);
    if (!isPageUrl(url.href) || !url.hostname || url.username || url.password) return { type: 'blocked', text };
    return { type: 'url', url: normalizeUrl(url.href), text };
  } catch { return { type: 'blocked', text }; }
}

export function navigationItem(query) {
  const intent = navigationIntent(query);
  if (!intent || intent.type === 'blocked') return null;
  return intent.type === 'url' ? { ...intent, title: intent.url, label: '打开网址' } :
    { ...intent, title: intent.text, label: '网页搜索' };
}
