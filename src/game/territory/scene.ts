import Phaser from 'phaser'
import { TILE } from '../draw'
import { TerritoryCamera, type CameraOptions } from './camera'
import { createTerritoryFixture, type TerritoryFixture } from './fixtures'
import { createTerritoryHud } from './hud'
import { bindTerritoryInput } from './input'
import { createTerritoryHost, type TerritoryModule } from './interaction'
import { TerritoryRenderer } from './renderer'

export class TerritoryScene extends Phaser.Scene {
  constructor(
    private readonly fixture: TerritoryFixture,
    private readonly modules: readonly TerritoryModule[],
    private readonly cameraOptions?: CameraOptions,
  ) {
    super('territory-dev')
  }

  create() {
    const hud = createTerritoryHud(this.fixture)
    const lifetime = new AbortController()
    const { signal } = lifetime
    const camera = this.cameras.main
    const viewport = () => {
      const { width, height } = this.scale.gameSize
      const y = Math.max(0, Math.min(height - 1, Math.ceil(hud.header.getBoundingClientRect().height)))
      return { x: 0, y, w: Math.max(1, width), h: Math.max(1, height - y) }
    }
    const renderer = new TerritoryRenderer(this)
    let host: ReturnType<typeof createTerritoryHost> | undefined
    let detachInput: (() => void) | undefined
    let observer: ResizeObserver | undefined
    const resize = () => host?.resize(viewport())
    const dispose = () => {
      this.events.off(Phaser.Scenes.Events.SHUTDOWN, dispose)
      this.events.off(Phaser.Scenes.Events.DESTROY, dispose)
      this.scale.off(Phaser.Scale.Events.RESIZE, resize)
      observer?.disconnect()
      lifetime.abort()
      try {
        detachInput?.()
        host?.dispose()
      } finally {
        renderer.dispose()
        hud.dispose()
      }
    }
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, dispose)
    this.events.once(Phaser.Scenes.Events.DESTROY, dispose)
    try {
      const run = createTerritoryFixture(this.fixture)
      hud.update(run)
      host = createTerritoryHost({
        run,
        camera: new TerritoryCamera(viewport(), this.cameraOptions),
        tileSize: TILE,
        renderRun: (run) => { renderer.render(run); hud.update(run) },
        renderCamera: ({ viewport, center, zoom }) => {
          camera.setViewport(viewport.x, viewport.y, viewport.w, viewport.h)
          camera.setZoom(zoom).centerOn(center.x, center.y)
        },
        renderOverlays: (layers) => renderer.renderOverlays(layers),
        modeChanged: (mode) => {
          hud.pan.setAttribute('aria-pressed', String(mode === 'camera'))
        },
        showStatus: hud.status,
        mountHud: hud.mount,
        unmountHud: hud.unmount,
      }, this.modules)
      // Module mounting can wrap the header before the first frame.
      resize()
      host.camera.fit()
      hud.fit.addEventListener('click', () => host?.camera.fit(), { signal })
      hud.pan.addEventListener('click', () => host?.togglePanMode(), { signal })
      detachInput = bindTerritoryInput(this.game.canvas, hud.root, host, () => ({
        w: this.scale.gameSize.width, h: this.scale.gameSize.height,
      }))
      this.scale.on(Phaser.Scale.Events.RESIZE, resize)
      observer = new ResizeObserver(resize)
      observer.observe(hud.header)
    } catch (error) {
      hud.status(error instanceof Error ? error.message : String(error))
      hud.fit.disabled = hud.pan.disabled = true
    }
  }
}
