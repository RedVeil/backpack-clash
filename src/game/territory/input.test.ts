/**
 * @vitest-environment jsdom
 */
import { describe, expect, it, vi } from 'vitest'
import { TerritoryCamera } from './camera'
import { createTerritoryFixture } from './fixtures'
import { createTerritoryHost, type TerritoryModule } from './interaction'
import { bindTerritoryInput } from './input'

function harness(onKey = vi.fn(() => true)) {
  const run = createTerritoryFixture('small')
  const camera = new TerritoryCamera({ x: 0, y: 55, w: 800, h: 500 })
  const hud = document.createElement('div')
  document.body.append(hud)
  const shopButton = document.createElement('button')
  shopButton.type = 'button'
  shopButton.textContent = 'Farm'
  hud.append(shopButton)
  const canvas = document.createElement('canvas')
  document.body.append(canvas)
  const module: TerritoryModule = {
    id: 'buildings',
    mount(context) {
      buildingsCtx = context
      context.mountHud('panel')
      return { onKey }
    },
  }
  let buildingsCtx!: { activate(mode: 'building-placement'): void }
  const host = createTerritoryHost({
    run,
    camera,
    tileSize: 16,
    renderRun: vi.fn(),
    renderCamera: vi.fn(),
    renderOverlays: vi.fn(),
    showStatus: vi.fn(),
    modeChanged: vi.fn(),
    mountHud: (_owner, slot) => {
      const node = document.createElement('div')
      node.dataset.slot = slot
      hud.append(node)
      return node
    },
    unmountHud: vi.fn(),
  }, [module])
  const detach = bindTerritoryInput(canvas, hud, host, () => ({ w: 800, h: 600 }))
  buildingsCtx.activate('building-placement')
  shopButton.focus()
  return { host, onKey, shopButton, canvas, hud, detach }
}

function dispatchKey(target: HTMLElement, key: string) {
  target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
}

describe('territory keyboard input', () => {
  it('delivers R to the active module while HUD shop focus is on a button', () => {
    const { onKey, shopButton, detach, hud, canvas } = harness()
    dispatchKey(shopButton, 'r')
    expect(onKey).toHaveBeenCalledWith(expect.objectContaining({ key: 'r' }))
    detach()
    hud.remove()
    canvas.remove()
  })

  it('ignores shortcuts while typing in an editable field', () => {
    const { onKey, hud, canvas, detach } = harness()
    const input = document.createElement('input')
    hud.append(input)
    input.focus()
    dispatchKey(input, 'r')
    expect(onKey).not.toHaveBeenCalled()
    detach()
    hud.remove()
    canvas.remove()
  })
})