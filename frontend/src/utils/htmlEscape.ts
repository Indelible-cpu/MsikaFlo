export function escapeHtml(input: unknown): string {
  return String(input ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function safeMediaSrc(src: unknown): string {
  const clean = String(src || '').trim();
  if (!clean) return '';
  if (
    clean.startsWith('data:image/') ||
    clean.startsWith('https://') ||
    clean.startsWith('http://') ||
    clean.startsWith('/')
  ) {
    return escapeHtml(clean);
  }
  return '';
}
