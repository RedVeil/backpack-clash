import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { exportGodotFixtures, type FixtureFile } from './exportFixtures'
import { portableJson } from './portableJson'

const FIXTURE_ROOT = 'fixtures/godot'

describe('Godot migration fixtures', () => {
  it('exports identical JSON for identical inputs', () => {
    const first = exportGodotFixtures()
    const second = exportGodotFixtures()
    expect(second.map((file) => file.path)).toEqual(first.map((file) => file.path))
    expect(second.map((file) => file.body)).toEqual(first.map((file) => file.body))
    expect(first.length).toBeGreaterThan(10)
  })

  it('matches the committed fixture files', () => {
    const exported = exportGodotFixtures()
    if (process.env.GODOT_FIXTURE_EXPORT === '1') writeFixtures(FIXTURE_ROOT, exported)
    const committed = listFiles(FIXTURE_ROOT)
    expect(committed).toEqual(exported.map((file) => file.path))
    for (const file of exported) {
      expect(readFileSync(`${FIXTURE_ROOT}/${file.path}`, 'utf8'), file.path).toBe(file.body)
    }
  })

  it('round-trips portable JSON without TypeScript-only values', () => {
    const sample = exportGodotFixtures()[0]!
    const parsed = JSON.parse(sample.body) as unknown
    expect(portableJson(parsed)).toBe(sample.body)
  })
})

function writeFixtures(root: string, files: readonly FixtureFile[]): void {
  for (const file of files) {
    const target = `${root}/${file.path}`
    const slash = target.lastIndexOf('/')
    mkdirSync(target.slice(0, slash), { recursive: true })
    writeFileSync(target, file.body)
  }
}

function listFiles(root: string, prefix = ''): string[] {
  const out: string[] = []
  for (const name of readdirSync(root).sort()) {
    const path = prefix ? `${prefix}/${name}` : name
    if (statSync(`${root}/${name}`).isDirectory()) out.push(...listFiles(`${root}/${name}`, path))
    else out.push(path)
  }
  return out
}
