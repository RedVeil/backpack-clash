import Phaser from 'phaser'
import { proceduralCombatDevelopmentConfig } from '../config'
import { buildProceduralFixture } from '../content/proceduralRivals'
import { createCommitController } from '../recording'
import { replayBattle } from '../recording/replay'
import { executeCommand } from '../sim/commands'
import { createRng, formatSeed } from '../sim/rng'
import { createRun } from '../sim/run'
import type { RunState } from '../sim/types'
import type { FightSceneData } from './fightScene'
import { gameRecorder, openGameLibrary } from './snapshotLibrary'

/** A standalone fixture and replay entry while the territory build interface is being integrated. */
export class CombatDemoScene extends Phaser.Scene {
  constructor(private readonly battleId: string | null) {
    super('combat-demo')
  }

  create() {
    if (this.battleId !== null) void this.loadReplay(this.battleId)
    else this.fixture()
  }

  private fixture() {
    const controller = createCommitController()
    let run: RunState | undefined
    const panel = makePanel('Procedural combat development fixture')
    const button = document.createElement('button')
    button.textContent = 'Ready'
    panel.actions.prepend(button)
    try {
      const seed = formatSeed(1)
      const initial = createRun({
        config: proceduralCombatDevelopmentConfig(), seed, runKey: crypto.randomUUID(),
      })
      const built = buildProceduralFixture(initial, 'mixed', createRng(seed))
      if (!built.ok) throw new Error(built.message)
      run = built.run
      panel.status.textContent = `${run.city.territory.startingTileCount} starting tiles · Barracks and farm`
    } catch (error) {
      button.disabled = true
      panel.status.textContent = message(error)
    }

    button.addEventListener('click', async () => {
      if (!run) return
      button.disabled = true
      panel.status.textContent = 'Preparing and recording battle…'
      const config = run.rules.config
      const result = await controller.commit(() => gameRecorder(config), {
        run, runId: run.runKey, origin: { type: 'human' }, proceduralProfile: 'military',
      })
      run = result.run
      if (result.status !== 'recorded' && result.status !== 'recovered') {
        panel.status.textContent = result.status === 'failed' ? message(result.error)
          : result.status === 'rejected' ? result.message : `Ready was ${result.status}.`
        button.textContent = controller.pending ? 'Retry save' : 'Ready'
        button.disabled = false
        return
      }
      const battle = executeCommand(run, { type: 'beginBattle', recordId: result.attempt.battleId })
      if (!battle.ok) {
        panel.status.textContent = battle.message
        return
      }
      panel.root.remove()
      this.startFight({
        run: battle.run, enemy: result.enemy, fight: result.fight,
        fixture: true,
      })
    })
  }

  private async loadReplay(battleId: string) {
    const panel = makePanel('Battle replay')
    panel.status.textContent = 'Reconstructing the recorded battle…'
    try {
      const result = await replayBattle(await openGameLibrary(), battleId)
      if (!result.ok) {
        panel.status.textContent = result.message
        return
      }
      panel.root.remove()
      this.startFight({
        replay: { ...result.progress, city: result.player, rules: result.rules, shop: { kinds: [] } },
        enemy: result.enemy, prepared: result.prepared, fight: result.fight,
      })
    } catch (error) {
      panel.status.textContent = message(error)
    }
  }

  private startFight(data: FightSceneData) {
    this.scene.start('fight', data)
  }
}

function makePanel(title: string) {
  const root = document.createElement('article')
  root.className = 'explorer-detail'
  root.dataset.combatDemo = ''
  const heading = document.createElement('h2')
  heading.textContent = title
  const status = document.createElement('p')
  status.role = 'status'
  const actions = document.createElement('p')
  const explorer = document.createElement('a')
  explorer.href = `${location.pathname}#explorer`
  explorer.textContent = 'Snapshot Explorer'
  actions.append(explorer)
  root.append(heading, status, actions)
  document.getElementById('hud')!.append(root)
  return { root, status, actions }
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
