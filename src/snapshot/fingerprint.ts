import { canonicalJson } from './canonical'
import { sha256Hex } from './hash'

/** Fingerprint of a city body. The id of a content row is this value. */
export function contentFingerprint(content: unknown): string {
  return sha256Hex(canonicalJson(content))
}

/**
 * Fingerprint of a balance document.
 * Pass the config object in. This module does not read the global balance table.
 */
export function fingerprintBalance(config: unknown): string {
  return sha256Hex(canonicalJson(config))
}
