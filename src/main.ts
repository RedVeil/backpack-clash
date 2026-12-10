import Phaser from 'phaser'
import { installGameExplorer } from './explorer/gameEntry'
import { CombatDemoScene } from './game/combatDemoScene'
import { BuildScene } from './game/buildScene'
import { FightScene } from './game/fightScene'
import './style.css'

installGameExplorer()

const params = new URLSearchParams(location.search)
const replay = params.get('battle-replay')
const fixture = import.meta.env.DEV && params.get('procedural-combat') === '1'
const firstScene = fixture || replay !== null ? new CombatDemoScene(replay) : BuildScene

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
  scene: [firstScene, FightScene],
})
