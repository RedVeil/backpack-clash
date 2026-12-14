import {
  cellKey,
  cellSet,
  cellsEqual,
  compareEvaluationOrder,
  inBounds,
} from './cells'
import type {
  SandBattlefield,
  SandContestedDestination,
  SandMovementCandidate,
  SandMovementIntention,
  SandRejectedMove,
  SandResolutionResult,
  SandResolvedMove,
  SandResolverOptions,
  SandUnitId,
} from './types'

const DEFAULT_MAX_PASSES = 64

type AcceptedMap = Map<SandUnitId, SandResolvedMove>

type ValidateResult =
  | { ok: true }
  | { ok: false; reason: SandRejectedMove['reason']; detail?: string; retryPass: boolean }

function vacatedAndAcquired(
  from: readonly { x: number; y: number }[],
  to: readonly { x: number; y: number }[],
): { vacated: Set<string>; acquired: Set<string>; retained: Set<string> } {
  const fromSet = cellSet(from)
  const toSet = cellSet(to)
  const retained = new Set<string>()
  const vacated = new Set<string>()
  const acquired = new Set<string>()
  for (const key of fromSet) {
    if (toSet.has(key)) retained.add(key)
    else vacated.add(key)
  }
  for (const key of toSet) {
    if (!fromSet.has(key)) acquired.add(key)
  }
  return { vacated, acquired, retained }
}

function isStationaryCandidate(
  intention: SandMovementIntention,
  candidate: SandMovementCandidate,
): boolean {
  return cellsEqual(intention.occupiedCells, candidate.destinationCells)
}

function buildInitialOccupancy(intentions: readonly SandMovementIntention[]): Map<string, SandUnitId> {
  const map = new Map<string, SandUnitId>()
  for (const intention of intentions) {
    for (const cell of intention.occupiedCells) {
      map.set(cellKey(cell), intention.id)
    }
  }
  return map
}

function intentionById(intentions: readonly SandMovementIntention[]): Map<SandUnitId, SandMovementIntention> {
  return new Map(intentions.map((i) => [i.id, i]))
}

function projectedDestinationCells(accepted: AcceptedMap, id: SandUnitId): readonly { x: number; y: number }[] | null {
  return accepted.get(id)?.toCells ?? null
}

function unitVacatesCell(accepted: AcceptedMap, unitId: SandUnitId, cellKeyStr: string): boolean {
  const move = accepted.get(unitId)
  if (!move) return false
  const { vacated } = vacatedAndAcquired(move.fromCells, move.toCells)
  return vacated.has(cellKeyStr)
}

function isDirectSwap(
  a: SandMovementIntention,
  aDest: readonly { x: number; y: number }[],
  b: SandMovementIntention,
  bDest: readonly { x: number; y: number }[],
): boolean {
  const aParts = vacatedAndAcquired(a.occupiedCells, aDest)
  const bParts = vacatedAndAcquired(b.occupiedCells, bDest)
  if (aParts.acquired.size === 0 || bParts.acquired.size === 0) return false
  for (const key of aParts.acquired) {
    if (!cellSet(b.occupiedCells).has(key)) return false
  }
  for (const key of bParts.acquired) {
    if (!cellSet(a.occupiedCells).has(key)) return false
  }
  for (const key of aParts.vacated) {
    if (!bParts.acquired.has(key)) return false
  }
  for (const key of bParts.vacated) {
    if (!aParts.acquired.has(key)) return false
  }
  return true
}

function dependencyCycle(
  unitId: SandUnitId,
  dependsOn: Map<SandUnitId, Set<SandUnitId>>,
): SandUnitId[] | null {
  const visiting = new Set<SandUnitId>()
  const visited = new Set<SandUnitId>()

  function dfs(id: SandUnitId, path: SandUnitId[]): SandUnitId[] | null {
    if (visiting.has(id)) {
      const idx = path.indexOf(id)
      return idx >= 0 ? path.slice(idx) : [id]
    }
    if (visited.has(id)) return null
    visiting.add(id)
    const next = dependsOn.get(id)
    if (next) {
      for (const dep of next) {
        const cycle = dfs(dep, [...path, id])
        if (cycle) return cycle
      }
    }
    visiting.delete(id)
    visited.add(id)
    return null
  }

  return dfs(unitId, [])
}

function validateCandidate(
  field: SandBattlefield,
  intention: SandMovementIntention,
  candidate: SandMovementCandidate,
  accepted: AcceptedMap,
  initialOcc: Map<string, SandUnitId>,
  byId: Map<SandUnitId, SandMovementIntention>,
  dependsScratch: Map<SandUnitId, Set<SandUnitId>>,
  candidateIndexByUnit: Map<SandUnitId, number>,
): ValidateResult {
  if (isStationaryCandidate(intention, candidate)) {
    return { ok: true }
  }
  if (candidate.movementCost > intention.movementBudget) {
    return { ok: false, reason: 'insufficient_budget', retryPass: false }
  }
  for (const cell of candidate.destinationCells) {
    if (!inBounds(field, cell)) {
      return { ok: false, reason: 'out_of_bounds', retryPass: false }
    }
    if (!field.isNavigable(cell)) {
      return { ok: false, reason: 'not_navigable', retryPass: false }
    }
  }

  const destKeys = cellSet(candidate.destinationCells)
  for (const [otherId, move] of accepted) {
    if (otherId === intention.id) continue
    for (const cell of move.toCells) {
      if (destKeys.has(cellKey(cell))) {
        return {
          ok: false,
          reason: 'contested_destination',
          detail: `lost to ${String(otherId)}`,
          retryPass: false,
        }
      }
    }
  }

  for (const [otherId, other] of byId) {
    if (otherId === intention.id) continue
    const acceptedDest = projectedDestinationCells(accepted, otherId)
    const pendingIdx = candidateIndexByUnit.get(otherId) ?? 0
    const pendingDest =
      acceptedDest
      ?? other.candidates[pendingIdx]?.destinationCells
      ?? other.occupiedCells
    if (isDirectSwap(intention, candidate.destinationCells, other, pendingDest)) {
      return { ok: false, reason: 'direct_swap', retryPass: false }
    }
  }

  const { acquired, retained } = vacatedAndAcquired(intention.occupiedCells, candidate.destinationCells)
  dependsScratch.set(intention.id, new Set())

  for (const key of acquired) {
    const occupant = initialOcc.get(key)
    if (occupant === undefined) continue
    if (occupant === intention.id) continue

  const occMove = accepted.get(occupant)
    if (!occMove) {
      return {
        ok: false,
        reason: 'stationary_blocker',
        detail: String(occupant),
        retryPass: true,
      }
    }
    if (!unitVacatesCell(accepted, occupant, key)) {
      return {
        ok: false,
        reason: 'dependency_unsatisfied',
        detail: String(occupant),
        retryPass: true,
      }
    }
    dependsScratch.get(intention.id)!.add(occupant)
  }

  const cycle = dependencyCycle(intention.id, dependsScratch)
  if (cycle && cycle.length > 1) {
    return { ok: false, reason: 'dependency_cycle', detail: cycle.map(String).join('->'), retryPass: false }
  }

  for (const key of destKeys) {
    if (retained.has(key)) continue
    const occupant = initialOcc.get(key)
    if (occupant === undefined || occupant === intention.id) continue
    if (!accepted.has(occupant)) {
      return {
        ok: false,
        reason: 'stationary_blocker',
        detail: String(occupant),
        retryPass: true,
      }
    }
  }

  return { ok: true }
}

function sortForEvaluation(intentions: readonly SandMovementIntention[], tick: number): SandMovementIntention[] {
  return [...intentions].sort((a, b) => compareEvaluationOrder(a, b, tick))
}

export function resolveSandMovements(
  field: SandBattlefield,
  intentions: readonly SandMovementIntention[],
  options: SandResolverOptions = {},
): SandResolutionResult {
  const maxPasses = options.maxPasses ?? DEFAULT_MAX_PASSES
  const collectDiagnostics = options.diagnostics === true
  const evalOrder = sortForEvaluation(intentions, field.tick)
  const byId = intentionById(intentions)
  const initialOcc = buildInitialOccupancy(intentions)
  const accepted: AcceptedMap = new Map()
  const candidateIndex = new Map<SandUnitId, number>()
  for (const intention of intentions) candidateIndex.set(intention.id, 0)

  const rejected: SandRejectedMove[] = []
  const contested: SandContestedDestination[] = []
  const dependencyFailures: { id: SandUnitId; blockedBy: SandUnitId }[] = []
  const stationaryBlockers: { id: SandUnitId; cell: import('./types').SandCell; blockerId: SandUnitId }[] = []
  const cycles: { ids: SandUnitId[] }[] = []
  const alternativeAttempts: { id: SandUnitId; candidateIndex: number }[] = []
  const dependsScratch = new Map<SandUnitId, Set<SandUnitId>>()

  let passCount = 0
  for (; passCount < maxPasses; passCount++) {
    let acceptedThisPass = false
    for (const intention of evalOrder) {
      if (accepted.has(intention.id)) continue
      let idx = candidateIndex.get(intention.id)!
      while (idx < intention.candidates.length) {
        const candidate = intention.candidates[idx]!
        const validation = validateCandidate(
          field,
          intention,
          candidate,
          accepted,
          initialOcc,
          byId,
          dependsScratch,
          candidateIndex,
        )
      if (validation.ok) {
        if (!isStationaryCandidate(intention, candidate)) {
          accepted.set(intention.id, {
            id: intention.id,
            candidateIndex: idx,
            fromCells: intention.occupiedCells,
            toCells: candidate.destinationCells,
            movementCost: candidate.movementCost,
          })
        } else {
          accepted.set(intention.id, {
            id: intention.id,
            candidateIndex: idx,
            fromCells: intention.occupiedCells,
            toCells: intention.occupiedCells,
            movementCost: 0,
          })
        }
        acceptedThisPass = true
        break
      }

      if (collectDiagnostics) {
        rejected.push({
          id: intention.id,
          candidateIndex: idx,
          reason: validation.reason,
          detail: validation.detail,
        })
        if (validation.reason === 'contested_destination') {
          const dest = candidate.destinationCells[0]
          if (dest) {
            for (const [winnerId, move] of accepted) {
              if (move.toCells.some((c) => cellKey(c) === cellKey(dest))) {
                contested.push({ cell: dest, winnerId, loserId: intention.id })
                break
              }
            }
          }
        }
        if (validation.reason === 'dependency_unsatisfied' && validation.detail) {
          dependencyFailures.push({
            id: intention.id,
            blockedBy: validation.detail as unknown as SandUnitId,
          })
        }
        if (validation.reason === 'stationary_blocker' && validation.detail) {
          const cell = candidate.destinationCells[0]
          if (cell) {
            stationaryBlockers.push({
              id: intention.id,
              cell,
              blockerId: validation.detail as unknown as SandUnitId,
            })
          }
        }
        if (validation.reason === 'dependency_cycle' && validation.detail) {
          cycles.push({ ids: validation.detail.split('->') })
        }
      }

      if (validation.reason === 'contested_destination' && options.shouldRemainStationary) {
        const dest = candidate.destinationCells[0]
        let winner: SandMovementIntention | undefined
        if (dest) {
          for (const [winnerId, move] of accepted) {
            if (move.toCells.some((c) => cellKey(c) === cellKey(dest))) {
              winner = byId.get(winnerId)
              break
            }
          }
        }
        if (winner && dest) {
          const winnerMove = accepted.get(winner.id)!
          const anchor =
            winnerMove.toCells.reduce(
              (best, c) => (c.x > best.x || (c.x === best.x && c.y < best.y) ? c : best),
              winnerMove.toCells[0]!,
            )
          if (
            options.shouldRemainStationary({
              unit: intention,
              lostContestTo: winner,
              lostCandidate: candidate,
              winnerProjectedAnchor: anchor,
            })
          ) {
            accepted.set(intention.id, {
              id: intention.id,
              candidateIndex: idx,
              fromCells: intention.occupiedCells,
              toCells: intention.occupiedCells,
              movementCost: 0,
            })
            if (collectDiagnostics) {
              rejected.push({
                id: intention.id,
                candidateIndex: idx,
                reason: 'behavior_remain_stationary',
              })
            }
            acceptedThisPass = true
            break
          }
        }
      }

      if (validation.retryPass) {
        break
      }

        if (collectDiagnostics) {
          alternativeAttempts.push({ id: intention.id, candidateIndex: idx })
        }
        idx += 1
        candidateIndex.set(intention.id, idx)
      }
    }
    if (!acceptedThisPass) break
  }

  const acceptedList = [...accepted.values()].filter(
    (m) => !cellsEqual(m.fromCells, m.toCells),
  )

  const couldNotMove: SandUnitId[] = []
  for (const intention of intentions) {
    const move = accepted.get(intention.id)
    const moved = move !== undefined && !cellsEqual(move.fromCells, move.toCells)
    if (moved) continue
    const hasMoveOption = intention.candidates.some(
      (c) => !cellsEqual(c.destinationCells, intention.occupiedCells),
    )
    if (hasMoveOption) couldNotMove.push(intention.id)
  }

  if (collectDiagnostics) {
    return {
      accepted: acceptedList,
      diagnostics: {
        passCount,
        submitted: intentions,
        accepted: acceptedList,
        rejected,
        contested,
        dependencyFailures,
        stationaryBlockers,
        cycles,
        alternativeAttempts,
        couldNotMove,
      },
    }
  }
  return { accepted: acceptedList }
}

/** Final occupancy after applying accepted moves; does not mutate inputs. */
export function projectOccupancy(
  intentions: readonly SandMovementIntention[],
  accepted: readonly SandResolvedMove[],
): Map<string, SandUnitId> {
  const acceptedMap = new Map(accepted.map((m) => [m.id, m]))
  const occ = new Map<string, SandUnitId>()

  for (const intention of intentions) {
    const move = acceptedMap.get(intention.id)
    const cells = move ? move.toCells : intention.occupiedCells
    for (const cell of cells) occ.set(cellKey(cell), intention.id)
  }
  return occ
}

export function detectOccupancyOverlaps(occ: Map<string, SandUnitId>): string[] {
  const seen = new Map<string, SandUnitId>()
  const overlaps: string[] = []
  for (const [key, id] of occ) {
    const prev = seen.get(key)
    if (prev !== undefined && prev !== id) overlaps.push(key)
    else seen.set(key, id)
  }
  return overlaps
}