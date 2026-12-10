import { evaluateCommand, executeCommand } from '../../sim/commands'
import type { CommandPreview, GameplayCommand, RejectionCode } from '../../sim/commands'
import type { RunState } from '../../sim/types'
import type { Coord, Rect } from '../../territory'
import type { TerritoryCamera } from './camera'
import { containsPoint, screenToWorld, territoryWorldBounds, tilesToWorld, worldToTile, type CameraView } from './coordinates'
import { PreviewLayers, type PreviewLayer, type TerritoryOverlay } from './overlays'
import type { PlayUiBridge } from './play/playUi'

export const MODULE_MODES = {
  buildings: ['inspect', 'building-placement'],
  market: ['parcel-placement'],
  land: ['land-purchase'],
  terrain: ['terrain-inspection', 'terrain-clearing'],
} as const

export type ModuleId = keyof typeof MODULE_MODES
export type ModuleMode<Id extends ModuleId = ModuleId> = (typeof MODULE_MODES)[Id][number]
export type InteractionMode = ModuleMode | 'camera'

type DeepReadonly<T> = T extends (...args: never[]) => unknown
  ? T
  : { readonly [K in keyof T]: DeepReadonly<T[K]> }
export type ReadonlyRunState = DeepReadonly<RunState>
export type BuildEditCommand = Extract<GameplayCommand, {
  type: 'placeBuilding' | 'moveBuilding' | 'setOutputDirection' | 'upgradeBuilding'
    | 'buyTile' | 'buyParcel' | 'repositionParcel' | 'rerollLandMarket' | 'clearTerrain'
}>

export type BuildEditResult =
  | { readonly ok: true; readonly run: ReadonlyRunState; readonly preview: DeepReadonly<CommandPreview> }
  | { readonly ok: false; readonly run: ReadonlyRunState; readonly preview: DeepReadonly<CommandPreview>
      readonly code: RejectionCode; readonly message: string }

export type WorldPointer = Readonly<{
  screen: Readonly<Coord>
  world: Readonly<Coord>
  tile: Readonly<Coord>
}>

export type InteractionKey = Readonly<{
  key: string
  repeat: boolean
  shift: boolean
  alt: boolean
  ctrl: boolean
  meta: boolean
}>

export type Selection = Readonly<
  { type: 'building' | 'parcel'; id: string } | { type: 'tile'; tile: Readonly<Coord> }
>

export type HudSlot = 'tools' | 'panel'

export type InteractionContext<Id extends ModuleId> = {
  readonly signal: AbortSignal
  readonly tileSize: number
  readonly run: ReadonlyRunState
  readonly mode: InteractionMode
  readonly pointer: WorldPointer | null
  readonly selection: Selection | null
  readonly camera: {
    readonly view: CameraView
    readonly worldBounds: Readonly<Rect>
    fit(complete?: boolean): void
    pan(delta: Coord): void
    zoomBy(factor: number, anchor?: Coord): void
  }
  readonly preview: PreviewLayer
  evaluate(command: BuildEditCommand): DeepReadonly<CommandPreview>
  execute(command: BuildEditCommand): BuildEditResult
  activate(mode: ModuleMode<Id>): void
  cancel(): void
  select(selection: Selection | null): void
  status(message: string | null): void
  mountHud(slot: HudSlot): HTMLElement
  readonly playUi: PlayUiBridge | null
}

export type InteractionHooks<Id extends ModuleId = ModuleId> = {
  onEnter?(mode: ModuleMode<Id>): void
  onExit?(mode: ModuleMode<Id>): void
  onPointer?(pointer: WorldPointer | null): void
  onClick?(pointer: WorldPointer): void
  onKey?(key: InteractionKey): boolean | void
  /** Called at startup and after accepted edits, including edits by other packages. */
  onRunChange?(run: ReadonlyRunState): void
  dispose?(): void
}

export type InteractionModule<Id extends ModuleId> = {
  readonly id: Id
  mount(context: InteractionContext<Id>): InteractionHooks<Id>
}

export type TerritoryModule = { [Id in ModuleId]: InteractionModule<Id> }[ModuleId]

type InteractionHostOptions = {
  run: RunState
  camera: TerritoryCamera
  tileSize: number
  renderRun(run: RunState): void
  renderCamera(view: CameraView): void
  renderOverlays(layers: Iterable<readonly TerritoryOverlay[]>): void
  showStatus(message: string | null): void
  modeChanged(mode: InteractionMode): void
  mountHud(owner: ModuleId, slot: HudSlot): HTMLElement
  unmountHud(owner: ModuleId): void
  /** When false, build edit commands are rejected at the host boundary. */
  canEdit?: () => boolean
  playUi?: PlayUiBridge | null
}

type MountedModule = {
  hooks: InteractionHooks
  abort: AbortController
  preview: PreviewLayer
}

/** Reusable host for both the Phaser scene and tests with synthetic input. */
export function createTerritoryHost(options: InteractionHostOptions, modules: readonly TerritoryModule[] = []) {
  const { camera, tileSize } = options
  const overlays = new PreviewLayers<ModuleId>(options.renderOverlays)
  const mounted = new Map<ModuleId, MountedModule>()
  const owners = new Map<InteractionMode, ModuleId>()
  let run = options.run
  let mode: InteractionMode = 'inspect'
  let cameraGesture = false
  let pointer: WorldPointer | null = null
  let selection: Selection | null = null
  let screen: Coord | null = null
  let inputVersion = 0
  let closed = false
  let notifying = false

  const effectiveMode = (): InteractionMode => cameraGesture ? 'camera' : mode
  const active = () => mounted.get(owners.get(effectiveMode())!)
  const publishMode = () => options.modeChanged(effectiveMode())

  function pointerAt(position: Coord | null): WorldPointer | null {
    const view = camera.view
    if (!position || !containsPoint(view.viewport, position)) return null
    const world = screenToWorld(position, view)
    return { screen: { ...position }, world, tile: worldToTile(world, tileSize) }
  }

  function move(position: Coord | null) {
    if (closed) return
    screen = position
    pointer = effectiveMode() === 'camera' ? null : pointerAt(screen)
    active()?.hooks.onPointer?.(pointer)
  }

  function updateCamera() {
    if (closed) return
    options.renderCamera(camera.view)
    move(screen)
  }

  function fit(complete = false) {
    if (closed) return
    const map = run.city.territory.map
    const bounds = territoryWorldBounds(run.city.territory, tileSize)
    if (map && complete) camera.fit(tilesToWorld({ x: 0, y: 0, w: map.width + map.neutralWidth, h: map.height }, tileSize))
    else if (bounds && map) camera.fit({ x: bounds.x, y: Math.max(0, bounds.y - tileSize),
      w: bounds.w + 2 * tileSize, h: bounds.h + 2 * tileSize })
    else if (bounds) camera.fit(bounds)
    updateCamera()
  }

  function setMode(next: InteractionMode, reset = false) {
    if (closed || (mode === next && !reset)) return
    const outgoing = mounted.get(owners.get(mode)!)
    const previous = mode
    mode = next
    inputVersion++
    selection = null
    outgoing?.hooks.onExit?.(previous as ModuleMode)
    outgoing?.preview.clear()
    options.showStatus(null)
    if (next !== 'camera') mounted.get(owners.get(next)!)?.hooks.onEnter?.(next)
    publishMode()
    move(screen)
  }

  function notifyRun() {
    notifying = true
    try {
      options.renderRun(run)
      for (const entry of mounted.values()) entry.hooks.onRunChange?.(run)
    } finally {
      notifying = false
    }
  }

  function rejectEdit(command: BuildEditCommand): BuildEditResult {
    const preview = evaluateCommand(run, command)
    return {
      ok: false,
      run,
      preview,
      code: 'wrong-phase',
      message: 'City editing is locked while a battle is being prepared or recorded.',
    }
  }

  function execute(command: BuildEditCommand): BuildEditResult {
    if (closed || notifying) throw new Error('Execute commands from a live input or HUD handler.')
    if (options.canEdit?.() === false) return rejectEdit(command)
    const result = executeCommand(run, command)
    if (result.ok) {
      run = result.run
      options.showStatus(null)
      notifyRun()
      move(screen)
    } else {
      options.showStatus(result.message)
    }
    return result
  }

  const cameraControls = {
    get view() { return camera.view },
    get worldBounds() { return camera.worldBounds },
    fit,
    pan(delta: Coord) { if (!closed) { camera.pan(delta); updateCamera() } },
    zoomBy(factor: number, anchor?: Coord) { if (!closed) { camera.zoomBy(factor, anchor); updateCamera() } },
  }

  function mount<Id extends ModuleId>(module: InteractionModule<Id>) {
    const { id } = module
    if (mounted.has(id)) throw new Error(`Duplicate territory module: ${id}.`)
    const abort = new AbortController()
    const preview = overlays.open(id)
    const entry: MountedModule = { abort, preview, hooks: {} }
    mounted.set(id, entry)
    for (const ownMode of MODULE_MODES[id]) owners.set(ownMode, id)
    entry.hooks = module.mount({
      signal: abort.signal,
      tileSize,
      get run() { return run },
      get mode() { return effectiveMode() },
      get pointer() { return pointer },
      get selection() { return selection },
      camera: cameraControls,
      preview,
      evaluate: (command) => evaluateCommand(run, command),
      execute,
      activate: (next) => {
        if (!(MODULE_MODES[id] as readonly InteractionMode[]).includes(next)) {
          throw new Error(`Territory module ${id} does not own mode ${next}.`)
        }
        if (options.canEdit?.() === false && next !== 'inspect') {
          setMode('inspect', true)
          return
        }
        setMode(next)
      },
      cancel: () => setMode('inspect', true),
      select: (next) => { if (!closed && owners.get(effectiveMode()) === id) selection = next },
      status: (message) => { if (!closed) options.showStatus(message) },
      mountHud: (slot) => {
        if (closed) throw new Error('The territory host is closed.')
        return options.mountHud(id, slot)
      },
      playUi: options.playUi ?? null,
    }) as InteractionHooks
  }

  function dispose() {
    if (closed) return
    closed = true
    const errors: unknown[] = []
    try {
      mounted.get(owners.get(mode)!)?.hooks.onExit?.(mode as ModuleMode)
    } catch (error) {
      errors.push(error)
    }
    for (const [id, entry] of mounted) {
      entry.abort.abort()
      try {
        entry.hooks.dispose?.()
      } catch (error) {
        errors.push(error)
      } finally {
        overlays.release(id)
        options.unmountHud(id)
      }
    }
    mounted.clear()
    owners.clear()
    screen = pointer = selection = null
    if (errors.length) throw new AggregateError(errors, 'Territory interaction cleanup failed.')
  }

  try {
    for (const module of modules) {
      switch (module.id) {
        case 'buildings': mount(module); break
        case 'market': mount(module); break
        case 'land': mount(module); break
        case 'terrain': mount(module); break
      }
    }
    notifyRun()
    active()?.hooks.onEnter?.('inspect')
    fit()
    publishMode()
  } catch (error) {
    dispose()
    throw error
  }

  function replaceRun(next: RunState) {
    if (closed) return
    run = next
    notifyRun()
  }

  return {
    camera: cameraControls,
    get mode() { return effectiveMode() },
    get inputVersion() { return inputVersion },
    replaceRun,
    move,
    click(position: Coord, version: number) {
      if (closed || version !== inputVersion) return
      if (options.canEdit?.() === false) return
      const hit = pointerAt(position)
      if (hit) active()?.hooks.onClick?.(hit)
    },
    key(key: InteractionKey): boolean {
      if (closed) return false
      if (key.key === 'Escape') {
        setMode('inspect', true)
        return true
      }
      if (options.canEdit?.() === false) return false
      return active()?.hooks.onKey?.(key) === true
    },
    resize(viewport: Rect) { camera.resize(viewport); updateCamera() },
    togglePanMode() { setMode(mode === 'camera' ? 'inspect' : 'camera') },
    beginPan() {
      if (closed || cameraGesture) return
      const previous = active()
      cameraGesture = true
      pointer = null
      inputVersion++
      previous?.hooks.onPointer?.(null)
      publishMode()
    },
    endPan(position: Coord | null) {
      if (closed || !cameraGesture) return
      cameraGesture = false
      publishMode()
      move(position)
    },
    dispose,
  }
}

export type TerritoryHost = ReturnType<typeof createTerritoryHost>
