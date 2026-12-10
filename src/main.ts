import Phaser from 'phaser'
import { installGameExplorer } from './explorer/gameEntry'
import { CombatDemoScene } from './game/combatDemoScene'
import { BuildScene } from './game/buildScene'
import { FightScene } from './game/fightScene'
import { territoryDevModules } from './game/territory/devModules'
import { ProceduralPlayScene } from './game/territory/play/scene'
import { TerritoryScene } from './game/territory/scene'
import './style.css'

installGameExplorer()

const params = new URLSearchParams(location.search)
const replay = params.get('battle-replay')
const fixture = import.meta.env.DEV && params.get('procedural-combat') === '1'
const territory = import.meta.env.DEV ? params.get('procedural-territory') : null
const proceduralPlay = import.meta.env.DEV && params.get('procedural-play') === '1'
let firstScene: typeof BuildScene | Phaser.Scene = BuildScene
if (fixture || replay !== null) {
  firstScene = new CombatDemoScene(replay)
} else if (proceduralPlay) {
  firstScene = new ProceduralPlayScene()
} else if (territory === '1' || territory === 'small' || territory === 'expanded') {
  firstScene = new TerritoryScene(territory === 'expanded' ? 'expanded' : 'small',
    territoryDevModules(params.get('territory-module')))
}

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
  scene: [firstScene, FightScene, ProceduralPlayScene],
})
