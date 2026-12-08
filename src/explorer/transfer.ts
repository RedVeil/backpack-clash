import type { SnapshotLibrary, ImportReport } from '../persistence/types'
import { parseLibraryJson, serializeLibraryFile } from '../persistence/index'
import { ImportRejectedError, SnapshotLibraryError } from '../snapshot/errors'

export type ImportIssueView = {
  code: string
  path: string
  message: string
}

export type ImportFailure = {
  title: string
  issues: ImportIssueView[]
}

/** One sentence per store so inserted and reused rows are both visible. */
export function summarizeImport(report: ImportReport): string {
  return [
    `Contents inserted ${report.contentsInserted}, reused ${report.contentsReused}.`,
    `Occurrences inserted ${report.occurrencesInserted}, reused ${report.occurrencesReused}.`,
    `Battles inserted ${report.battlesInserted}, reused ${report.battlesReused}.`,
    `Balance documents inserted ${report.balancesInserted}, reused ${report.balancesReused}.`,
    `Archived records inserted ${report.archived}, already archived ${report.archiveReused}.`,
  ].join(' ')
}

export function describeImportError(error: unknown): ImportFailure {
  if (error instanceof ImportRejectedError) {
    return {
      title: 'Import rejected. Nothing from that file was written.',
      issues: error.issues.map((issue) => ({ code: issue.code, path: issue.path, message: issue.message })),
    }
  }
  if (error instanceof SnapshotLibraryError) {
    return {
      title: error.message,
      issues: [{ code: error.code, path: '', message: error.message }],
    }
  }
  const message = error instanceof Error ? error.message : 'Unknown import error.'
  return { title: 'Import failed.', issues: [{ code: 'unknown', path: '', message }] }
}

export async function exportLibraryText(
  library: SnapshotLibrary,
  meta: { appVersion: string; exportedAt: string },
): Promise<string> {
  return serializeLibraryFile(await library.exportLibrary(meta))
}

export async function importLibraryText(
  library: SnapshotLibrary,
  text: string,
  storedAt: string,
): Promise<ImportReport> {
  return library.importLibrary(parseLibraryJson(text), { storedAt })
}

export function libraryFileName(exportedAt: string): string {
  return `backpack-clash-snapshots-${exportedAt.replace(/[:.]/g, '-')}.json`
}

export function downloadLibraryFile(filename: string, contents: string): void {
  const blob = new Blob([contents], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}
