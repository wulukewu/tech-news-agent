/** Only in-site paths may be used as a post-login destination. */
export function safeRedirect(path: string | null, fallback = '/app/articles'): string {
  return path && path.startsWith('/') && !/^\/[/\\]/.test(path) ? path : fallback;
}
