/** Escape text that is inserted into HTML or SVG attributes. */
export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

/** Stored timestamps are UTC. Format the clock time without a local-zone shift. */
export function formatCapturedAt(iso: string): string {
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})/.exec(iso)
  if (!match) return iso
  return `${match[1]} ${match[2]} UTC`
}

export function formatScan(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return 'unavailable'
  if (ms < 10) return `${ms.toFixed(1)} ms`
  return `${Math.round(ms)} ms`
}
