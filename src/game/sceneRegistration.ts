import type Phaser from 'phaser'
import { BuildScene } from './buildScene'
import { CombatDemoScene } from './combatDemoScene'
import { FightScene } from './fightScene'
import { resolveRegisteredSceneKeys, type RegisteredSceneKey } from './sceneEntryKeys'
import { territoryDevModules } from './territory/devModules'
import { ProceduralPlayScene } from './territory/play/scene'
import { TerritoryScene } from './territory/scene'
import { NavigationMaskDevScene } from './navigationMaskDevScene'

export type { RegisteredSceneKey } from './sceneEntryKeys'
export { resolveRegisteredSceneKeys } from './sceneEntryKeys'

export type SceneRegistrationEntry =
  | typeof BuildScene
  | typeof FightScene
  | typeof ProceduralPlayScene
  | typeof NavigationMaskDevScene
  | Phaser.Scene

export type GameSceneRegistration = {
  scenes: SceneRegistrationEntry[]
  sceneKeys: readonly RegisteredSceneKey[]
}

/** Maps resolved keys to Phaser scene constructors or preconfigured instances. */
export function resolveGameSceneRegistration(
  searchParams: URLSearchParams,
  dev: boolean,
): GameSceneRegistration {
  const sceneKeys = resolveRegisteredSceneKeys(searchParams, dev)
  const replay = searchParams.get('battle-replay')
  const territory = dev ? searchParams.get('procedural-territory') : null

  const scenes: SceneRegistrationEntry[] = sceneKeys.map((key) => {
    switch (key) {
      case 'build':
        return BuildScene
      case 'fight':
        return FightScene
      case 'procedural-play':
        return ProceduralPlayScene
      case 'combat-demo':
        return new CombatDemoScene(replay)
      case 'territory-dev':
        return new TerritoryScene(
          territory === 'expanded' ? 'expanded' : 'small',
          territoryDevModules(searchParams.get('territory-module')),
        )
      case 'navigation-masks-dev':
        return NavigationMaskDevScene
    }
  })

  return { scenes, sceneKeys }
}