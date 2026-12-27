import { normalizeLegacyUrl } from './legacy-path';

/** Only in-site paths may be used as a post-login destination. */
export function safeRedirect(path: string | null, fallback = '/today'): string {
  if (!path?.startsWith('/') || /^\/[/\\]/.test(path) || /[\t\r\n]/.test(path)) return fallback;
  const url = new URL(path, 'https://local.invalid');
  normalizeLegacyUrl(url);
  // Removing a legacy prefix must never turn a local path into a network URL.
  return url.pathname.startsWith('//') ? fallback : url.pathname + url.search + url.hash;
}
