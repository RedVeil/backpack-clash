import { loadConfig } from './document'
import type { ValidatedConfig } from './types'
import { CONFIG_SCHEMA_VERSION } from './version'

/**
 * Explicit conversion of a schema 1 document into a schema 2 document with an
 * explicit legacy territory section. The game never calls this to run a schema
 * 1 document: `prepareRules` derives the same legacy rules from `grid` without
 * touching the document, so the original fingerprint stays attached to the
 * original content.
 *
 * The result is a different document with its own fingerprint. The input is
 * not modified. A schema 2 document is returned as it is.
 */
export function upgradeToSchema2(doc: ValidatedConfig): ValidatedConfig {
  if (doc.schemaVersion === CONFIG_SCHEMA_VERSION) return doc
  return loadConfig({ ...doc.config, territory: { mode: 'legacy' } })
}
