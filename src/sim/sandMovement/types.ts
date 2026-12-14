/** Grid cell in battlefield coordinates. */
export type SandCell = { readonly x: number; readonly y: number }

export type SandUnitId = string | number

export type SandSide = 0 | 1

/** One ranked movement option (cardinal one-cell shift or remain). */
export type SandMovementCandidate = {
  readonly destinationCells: readonly SandCell[]
  readonly movementCost: number
}

/** Unit movement submission for one tick. */
export type SandMovementIntention = {
  readonly id: SandUnitId
  readonly side: SandSide
  /** Logical anchor (updated on execution). */
  readonly anchor: SandCell
  readonly occupiedCells: readonly SandCell[]
  /** Remaining movement budget / readiness for this phase. */
  readonly movementBudget: number
  readonly candidates: readonly SandMovementCandidate[]
}

/** Passed to `isNavigable` so eligibility can depend on the mover. Valid only for the duration of the call. */
export type SandNavigationMover = {
  readonly id: SandUnitId
  readonly side: SandSide
  readonly origin: readonly SandCell[]
  readonly destination: readonly SandCell[]
}

export type SandBattlefield = {
  readonly width: number
  readonly height: number
  /** Simulation tick index; drives vertical evaluation parity. */
  readonly tick: number
  /**
   * Terrain and side eligibility. The mover argument carries side, identity, and the destination footprint.
   * A one-argument predicate still works. Navigation masks are supplied by the caller.
   */
  readonly isNavigable: (cell: SandCell, mover: SandNavigationMover) => boolean
}

export type SandInputError = 'overlapping-start' | 'duplicate-id'

export type SandResolvedMove = {
  readonly id: SandUnitId
  readonly candidateIndex: number
  readonly fromCells: readonly SandCell[]
  readonly toCells: readonly SandCell[]
  readonly movementCost: number
}

export type SandRejectionReason =
  | 'out_of_bounds'
  | 'not_navigable'
  | 'insufficient_budget'
  | 'contested_destination'
  | 'dependency_unsatisfied'
  | 'direct_swap'
  | 'dependency_cycle'
  | 'stationary_blocker'
  | 'behavior_remain_stationary'
  | 'no_candidates_left'

export type SandRejectedMove = {
  readonly id: SandUnitId
  readonly candidateIndex: number
  readonly reason: SandRejectionReason
  readonly detail?: string
}

export type SandContestedDestination = {
  readonly cell: SandCell
  readonly winnerId: SandUnitId
  readonly loserId: SandUnitId
}

export type SandResolutionDiagnostics = {
  readonly passCount: number
  readonly submitted: readonly SandMovementIntention[]
  readonly accepted: readonly SandResolvedMove[]
  readonly rejected: readonly SandRejectedMove[]
  readonly contested: readonly SandContestedDestination[]
  readonly dependencyFailures: readonly { readonly id: SandUnitId; readonly blockedBy: SandUnitId }[]
  readonly stationaryBlockers: readonly { readonly id: SandUnitId; readonly cell: SandCell; readonly blockerId: SandUnitId }[]
  readonly cycles: readonly { readonly ids: readonly SandUnitId[] }[]
  readonly alternativeAttempts: readonly { readonly id: SandUnitId; readonly candidateIndex: number }[]
  readonly couldNotMove: readonly SandUnitId[]
}

export type SandRemainStationaryContext = {
  readonly unit: SandMovementIntention
  readonly lostContestTo: SandMovementIntention
  readonly lostCandidate: SandMovementCandidate
  readonly winnerProjectedAnchor: SandCell
}

export type SandShouldRemainStationary = (ctx: SandRemainStationaryContext) => boolean

export type SandResolverOptions = {
  /**
   * Maximum resolution waves. Default is 64.
   * One wave accepts every chain that is valid for the current candidate of each unit.
   * A deferred higher-priority claim reserves its cells until that claim is accepted or eliminated.
   * Permanently blocked candidates advance together; a later candidate is tried on a following wave.
   * If a wave would otherwise stall, every deferred unit advances one candidate. That is the bound when the current preferences cannot all be satisfied.
   */
  readonly maxPasses?: number
  readonly diagnostics?: boolean
  readonly shouldRemainStationary?: SandShouldRemainStationary
}

export type SandResolutionResult = {
  readonly accepted: readonly SandResolvedMove[]
  /** Set when the input footprints or identities cannot be resolved. Accepted moves are empty. */
  readonly invalidReason?: SandInputError
  /**
   * Times the final occupancy sweep dropped a mover so finished footprints would not share a cell.
   * A normal valid battle stays at zero. The count is always reported so callers cannot hide it.
   */
  readonly occupancySafeguardActivations: number
  /**
   * Aggregate resolution counts. Present on a completed resolve.
   * Detailed diagnostic arrays are separate and optional.
   */
  readonly counts?: SandResolutionCounts
  readonly diagnostics?: SandResolutionDiagnostics
}

export type SandResolutionCounts = {
  readonly passCount: number
  readonly rejected: number
  readonly stationaryBlockers: number
  readonly contested: number
}

export type SandExecutionState = {
  readonly intentions: readonly SandMovementIntention[]
  /** Budget per unit id; mutated on execution. */
  readonly budgets: Map<SandUnitId, number>
  readonly anchors: Map<SandUnitId, SandCell>
  readonly occupiedByUnit: Map<SandUnitId, SandCell[]>
}

export type SandResolveAndExecuteResult = SandResolutionResult & {
  readonly executed: readonly SandResolvedMove[]
}