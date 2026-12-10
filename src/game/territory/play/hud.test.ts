/**
 * @vitest-environment jsdom
 */
import { describe, expect, it, afterEach } from 'vitest'
import type { ModuleId } from '../interaction'
import { derivePlayUiState } from './lifecycle'
import { createPlayHud, type PlayHudSnapshot } from './hud'
import { createProceduralPlayRun } from './run'

afterEach(() => {
  document.querySelector('.territory-play')?.remove()
  document.body.innerHTML = ''
})

describe('procedural play HUD', () => {
  it('mounts camera controls in the header', () => {
    document.body.innerHTML = '<div id="hud"></div>'
    const hud = mountHud()
    expect(hud.fit.isConnected).toBe(true)
    expect(hud.pan.isConnected).toBe(true)
    expect(hud.header.contains(hud.fit)).toBe(true)
    hud.dispose()
  })

  it('preserves module-owned disabled state across refresh and lock cycles', () => {
    document.body.innerHTML = '<div id="hud"></div>'
    const hud = mountHud()
    const panel = hud.mount('buildings', 'panel')
    const expensive = document.createElement('button')
    expensive.type = 'button'
    expensive.disabled = true
    expensive.textContent = 'Unaffordable'
    panel.append(expensive)

    const base = playHudSnapshot('buildings')
    hud.update({ ...base, editingAllowed: true })
    expect(expensive.disabled).toBe(true)

    hud.update({ ...base, editingAllowed: false })
    expect(expensive.disabled).toBe(true)
    expect(hud.panels.inert).toBe(true)
    expect(hud.tools.inert).toBe(true)

    hud.update({ ...base, editingAllowed: true })
    expect(expensive.disabled).toBe(true)
    expect(hud.panels.inert).toBe(false)
    hud.dispose()
  })
})

function mountHud() {
  return createPlayHud(() => undefined, {
    onReady() { /* noop */ },
    onNewRun() { /* noop */ },
    onExplorer() { /* noop */ },
  })
}

function playHudSnapshot(activeModule: ModuleId): PlayHudSnapshot {
  const run = createProceduralPlayRun({ seed: 'mulberry32-1:2', runKey: 'hud-test' })
  return {
    ...derivePlayUiState(run, { busy: false, pending: false }),
    run,
    activeModule,
    recordingDetail: '',
  }
}