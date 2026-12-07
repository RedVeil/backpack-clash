import { canonicalJson } from './canonical'
import { sha256Hex } from './hash'

/** Fingerprint of a city body. The id of a content row is this value. */
export async function contentFingerprint(content: unknown): Promise<string> {
  return sha256Hex(canonicalJson(content))
}

/**
 * Fingerprint of a balance document.
 * Pass the config object in. This module does not read the global balance table.
 */
export async function fingerprintBalance(config: unknown): Promise<string> {
  return sha256Hex(canonicalJson(config))
}
