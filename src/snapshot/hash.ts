/**
 * SHA-256 hex of a UTF-8 string.
 * The regression harness uses a 32-bit FNV of balance JSON to notice drift.
 * That value is not collision-resistant and is not a snapshot id.
 */
export async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text)
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  const view = new Uint8Array(digest)
  let hex = ''
  for (const byte of view) hex += byte.toString(16).padStart(2, '0')
  return hex
}
