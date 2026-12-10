import type { Coord, Rect } from '../../territory'
import { clientToScreen, containsPoint } from './coordinates'
import type { TerritoryHost } from './interaction'

/** Translate device events once. Only the active mode receives world input. */
export type TerritoryInputOptions = {
  /** When false, map clicks and edits are ignored; camera gestures still work. */
  editsEnabled?: () => boolean
}

export function bindTerritoryInput(
  canvas: HTMLCanvasElement, hud: HTMLElement, host: TerritoryHost, logicalSize: () => { w: number; h: number },
  options: TerritoryInputOptions = {},
): () => void {
  const abort = new AbortController()
  const { signal } = abort
  const previousTabIndex = canvas.getAttribute('tabindex')
  const previousLabel = canvas.getAttribute('aria-label')
  canvas.tabIndex = 0
  canvas.setAttribute('aria-label', 'Territory map')

  let space = false
  let press: { id: number; point: Coord; pan: boolean; version: number; moved: boolean } | null = null

  function position(event: MouseEvent): Coord {
    const { x, y, width: w, height: h } = canvas.getBoundingClientRect()
    return clientToScreen({ x: event.clientX, y: event.clientY }, { x, y, w, h }, logicalSize())
  }

  function inWorld(point: Coord): boolean {
    const viewport: Rect = host.camera.view.viewport
    return containsPoint(viewport, point)
  }

  function stop(point: Coord | null, click = false) {
    if (!press) return
    const previous = press
    press = null
    if (canvas.hasPointerCapture(previous.id)) canvas.releasePointerCapture(previous.id)
    if (previous.pan) host.endPan(point)
    else {
      host.move(point)
      if (click && point && !previous.moved) host.click(point, previous.version)
    }
  }

  canvas.addEventListener('pointerdown', (event) => {
    if (!event.isPrimary || press || event.button > 2) return
    const point = position(event)
    if (!inWorld(point)) return
    const editsBlocked = options.editsEnabled?.() === false
    const pan = event.button !== 0 || space || host.mode === 'camera' || (editsBlocked && event.button === 0)
    canvas.focus({ preventScroll: true })
    canvas.setPointerCapture(event.pointerId)
    press = { id: event.pointerId, point, pan, version: host.inputVersion, moved: false }
    if (pan) host.beginPan()
    else host.move(point)
    event.preventDefault()
  }, { signal })

  canvas.addEventListener('pointermove', (event) => {
    if (!event.isPrimary || (press && event.pointerId !== press.id)) return
    const point = position(event)
    if (press) {
      const delta = { x: point.x - press.point.x, y: point.y - press.point.y }
      if (press.pan) {
        host.camera.pan(delta)
        press.point = point
      } else if (Math.hypot(delta.x, delta.y) > 5) {
        press.moved = true
      }
    }
    host.move(point)
  }, { signal })

  canvas.addEventListener('pointerup', (event) => {
    if (press?.id === event.pointerId) {
      const point = position(event)
      // Pointer capture can deliver an up event over a HUD panel.
      const above = document.elementFromPoint(event.clientX, event.clientY)
      stop(above === canvas ? point : null, true)
    }
  }, { signal })
  const cancelPointer = (event: PointerEvent) => {
    if (press?.id === event.pointerId) stop(null)
  }
  canvas.addEventListener('pointercancel', cancelPointer, { signal })
  canvas.addEventListener('lostpointercapture', cancelPointer, { signal })
  canvas.addEventListener('pointerleave', () => { if (!press) host.move(null) }, { signal })
  canvas.addEventListener('contextmenu', (event) => event.preventDefault(), { signal })
  canvas.addEventListener('wheel', (event) => {
    const point = position(event)
    if (!inWorld(point)) return
    event.preventDefault()
    if (press && !press.pan) press.moved = true
    const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? logicalSize().h : 1)
    host.move(point)
    host.camera.zoomBy(Math.exp(-Math.max(-600, Math.min(600, delta)) * 0.002), point)
  }, { signal, passive: false })

  const blocksShortcut = (target: EventTarget | null): boolean => {
    if (!(target instanceof HTMLElement)) return true
    const tag = target.tagName
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true
    return target.isContentEditable
  }

  window.addEventListener('keydown', (event) => {
    const target = event.target
    if (!(target instanceof HTMLElement) || (target !== canvas && !hud.contains(target))) return
    if (blocksShortcut(target)) return
    if (event.key === 'Escape') {
      stop(null)
    }
    if (event.key === ' ' && target === canvas) {
      space = true
      event.preventDefault()
      return
    }
    if (options.editsEnabled?.() === false && event.key !== 'Escape') return
    if (host.key({
      key: event.key, repeat: event.repeat, shift: event.shiftKey, alt: event.altKey,
      ctrl: event.ctrlKey, meta: event.metaKey,
    })) event.preventDefault()
  }, { signal })
  window.addEventListener('keyup', (event) => { if (event.key === ' ') space = false }, { signal })
  const blur = () => { space = false; stop(null); host.move(null) }
  window.addEventListener('blur', blur, { signal })
  canvas.addEventListener('blur', blur, { signal })

  return () => {
    abort.abort()
    blur()
    if (previousTabIndex === null) canvas.removeAttribute('tabindex')
    else canvas.setAttribute('tabindex', previousTabIndex)
    if (previousLabel === null) canvas.removeAttribute('aria-label')
    else canvas.setAttribute('aria-label', previousLabel)
  }
}
