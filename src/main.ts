import Phaser from 'phaser'
import { installGameExplorer } from './explorer/gameEntry'
import { BuildScene } from './game/buildScene'
import { FightScene } from './game/fightScene'
import './style.css'

installGameExplorer()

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
  scene: [BuildScene, FightScene],
})
