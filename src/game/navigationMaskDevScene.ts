import Phaser from 'phaser'
import { TILE } from './draw'
import {
  NAVIGATION_FIXTURE_IDS,
  generatedNavigationFixture,
  type NavigationFixtureId,
} from '../battlefield/navigation/devFixtures'
import {
  layerColor,
  navigationVisualizationCells,
  type NavigationVisualizationLayer,
} from '../battlefield/navigation/visualization'

const LAYERS: readonly NavigationVisualizationLayer[] = [
  'physical-blocked',
  'general-strategic-exclusion',
  'player-navigable',
  'enemy-navigable',
  'player-opening-up',
  'player-opening-down',
]

export class NavigationMaskDevScene extends Phaser.Scene {
  constructor() {
    super('navigation-masks-dev')
  }

  create() {
    const panel = document.createElement('div')
    panel.style.cssText = 'position:fixed;top:8px;left:8px;z-index:20;background:#111b;color:#eef;padding:8px 10px;font:13px/1.4 system-ui;max-width:280px'
    const title = document.createElement('div')
    title.textContent = 'Navigation mask development view'
  title.style.fontWeight = '600'
    const fixtureSelect = document.createElement('select')
    for (const id of NAVIGATION_FIXTURE_IDS) {
      const option = document.createElement('option')
      option.value = id
      option.textContent = id
      fixtureSelect.append(option)
    }
    const layerSelect = document.createElement('select')
    for (const layer of LAYERS) {
      const option = document.createElement('option')
      option.value = layer
      option.textContent = layer
      layerSelect.append(option)
    }
    const status = document.createElement('div')
    status.style.marginTop = '6px'
    panel.append(title, fixtureSelect, layerSelect, status)
    document.body.append(panel)

    const graphics = this.add.graphics().setDepth(1)
    const labels = this.add.container(0, 0).setDepth(2)
    const textStyle = { fontSize: '9px', color: '#fff' }

    const draw = () => {
      const fixtureId = fixtureSelect.value as NavigationFixtureId
      const layer = layerSelect.value as NavigationVisualizationLayer
      const { battlefield, masks, label } = generatedNavigationFixture(fixtureId)
      const cells = navigationVisualizationCells(masks, layer)
      graphics.clear()
      labels.removeAll(true)
      for (const cell of cells) {
        graphics.fillStyle(Number.parseInt(cell.color.replace('#', ''), 16), 1)
        graphics.fillRect(cell.x * TILE, cell.y * TILE, TILE, TILE)
        if (cell.label) {
          const text = this.add.text(cell.x * TILE + 2, cell.y * TILE + 2, cell.label, textStyle)
          labels.add(text)
        }
      }
      graphics.lineStyle(1, 0xffffff, 0.12)
      for (let x = 0; x <= battlefield.width; x++) graphics.lineBetween(x * TILE, 0, x * TILE, battlefield.height * TILE)
      for (let y = 0; y <= battlefield.height; y++) graphics.lineBetween(0, y * TILE, battlefield.width * TILE, y * TILE)
      this.cameras.main.setBounds(0, 0, battlefield.width * TILE, battlefield.height * TILE)
      this.cameras.main.centerOn(battlefield.width * TILE / 2, battlefield.height * TILE / 2)
      status.textContent = `${label} · ${battlefield.width}×${battlefield.height} · ${layer} (${layerColor(layer)}) · player forward route ${
        masks.diagnostics.bySide[0].forwardRouteExists ? 'ok' : 'missing'
      }`
    }

    fixtureSelect.addEventListener('change', draw)
    layerSelect.addEventListener('change', draw)
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => panel.remove())
    this.events.once(Phaser.Scenes.Events.DESTROY, () => panel.remove())
    draw()
  }
}