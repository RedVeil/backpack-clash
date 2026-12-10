/**
 * @vitest-environment jsdom
 */
import { describe, expect, it } from 'vitest'
import { dismissFightOverlay, ensureHud, renderHud } from './hud'
import { shippedRules } from '../sim/rules'

describe('legacy fight HUD cleanup', () => {
  it('hides the result panel and combat controls after dismissFightOverlay', () => {
    document.body.innerHTML = '<div id="hud"></div>'
    ensureHud({
      onBuy: () => undefined,
      onUpgrade: () => undefined,
      onCycleFacing: () => undefined,
      onReady: () => undefined,
      onRestart: () => undefined,
      onContinue: () => undefined,
      onSkip: () => undefined,
      onTogglePaths: () => undefined,
      onToggleFields: () => undefined,
      onExportSnapshots: () => undefined,
      onRetrySnapshot: () => undefined,
    })
    const rules = shippedRules()
    renderHud({
      mode: 'fight',
      gold: 10,
      wins: 0,
      losses: 1,
      round: 2,
      tool: null,
      shop: { kinds: [] },
      unaffordable: [],
      upgrades: [],
      selectedBuildingLabel: null,
      canReady: false,
      hint: 'done',
      over: false,
      endReason: null,
      fighting: false,
      showPaths: true,
      showFields: false,
      result: { outcome: 'loss', loot: 0, scars: 'Carry 0 gold.' },
      snapshot: { state: 'idle', detail: '' },
    }, rules)
    expect(document.getElementById('result')?.hidden).toBe(false)
    dismissFightOverlay()
    expect(document.getElementById('result')?.hidden).toBe(true)
    expect(document.getElementById('fight-labels')?.hidden).toBe(true)
    expect(document.getElementById('continue')?.hidden).toBe(true)
    dismissFightOverlay()
    expect(document.getElementById('result')?.hidden).toBe(true)
  })
})