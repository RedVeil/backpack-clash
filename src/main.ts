import Phaser from 'phaser'
import { installGameExplorer } from './explorer/gameEntry'
import { resolveGameSceneRegistration } from './game/sceneRegistration'
import './style.css'

installGameExplorer()

const { scenes } = resolveGameSceneRegistration(
  new URLSearchParams(location.search),
  import.meta.env.DEV,
)

new Phaser.Game({
  type: Phaser.AUTO,
  parent: 'game',
  backgroundColor: '#171a14',
  banner: false,
  scale: {
    mode: Phaser.Scale.RESIZE,
    width: window.innerWidth,
    height: window.innerHeight,
  },
  input: {
    mouse: {
      preventDefaultWheel: true,
    },
  },
  scene: scenes,
})
