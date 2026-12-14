import { cellKey, evaluationAnchor } from './cells'
import type {
  SandBattlefield,
  SandCell,
  SandContestedDestination,
  SandInputError,
  SandMovementIntention,
  SandNavigationMover,
  SandRejectedMove,
  SandResolutionResult,
  SandResolvedMove,
  SandResolverOptions,
  SandUnitId,
} from './types'

/** Default bound on resolution waves. Each wave settles every chain that is valid for the current candidates. */
export const DEFAULT_MAX_PASSES = 64

const FAIL_NONE = 0
const FAIL_BOUNDS = 1
const FAIL_NAV = 2
const FAIL_BUDGET = 3

const TAG_NONE = 0
const TAG_OK = 1
const TAG_DEFER = 2
const TAG_STUCK = 3

const REASON_NONE = 0
const REASON_BLOCKED = 1
const REASON_CONTEST = 2
const REASON_SWAP = 3
const REASON_CYCLE = 4

const STATUS_OPEN = 0
const STATUS_MOVED = 1
const STATUS_STAY = 2

type Scratch = {
  unitCap: number
  cellCap: number
  candCap: number
  poolCap: number
  edgeCap: number
  occ: Int32Array
  claim: Int32Array
  member: Uint32Array
  memberStamp: number
  bestUnit: Int32Array
  bestStamp: Uint32Array
  stamp: number
  status: Uint8Array
  cand: Uint16Array
  tag: Uint8Array
  reason: Uint8Array
  alive: Uint8Array
  color: Uint8Array
  iterAt: Uint16Array
  priority: Int32Array
  acceptedAt: Int16Array
  originStart: Int32Array
  originCount: Uint16Array
  candStart: Int32Array
  candCount: Uint16Array
  candFail: Uint8Array
  candStay: Uint8Array
  candCost: Float64Array
  destStart: Int32Array
  destCount: Uint16Array
  acqStart: Int32Array
  acqCount: Uint16Array
  vacStart: Int32Array
  vacCount: Uint16Array
  pool: Int32Array
  depTo: Int32Array
  depCell: Int32Array
  depStart: Int32Array
  depCount: Uint16Array
  revTo: Int32Array
  revCell: Int32Array
  revStart: Int32Array
  revFill: Int32Array
  linkNext: Int32Array
  linkWho: Int32Array
  queue: Int32Array
  stack: Int32Array
  blocker: Int32Array
}

function createScratch(): Scratch {
  return {
    unitCap: 0,
    cellCap: 0,
    candCap: 0,
    poolCap: 0,
    edgeCap: 0,
    occ: new Int32Array(0),
    claim: new Int32Array(0),
    member: new Uint32Array(0),
    memberStamp: 1,
    bestUnit: new Int32Array(0),
    bestStamp: new Uint32Array(0),
    stamp: 1,
    status: new Uint8Array(0),
    cand: new Uint16Array(0),
    tag: new Uint8Array(0),
    reason: new Uint8Array(0),
    alive: new Uint8Array(0),
    color: new Uint8Array(0),
    iterAt: new Uint16Array(0),
    priority: new Int32Array(0),
    acceptedAt: new Int16Array(0),
    originStart: new Int32Array(0),
    originCount: new Uint16Array(0),
    candStart: new Int32Array(0),
    candCount: new Uint16Array(0),
    candFail: new Uint8Array(0),
    candStay: new Uint8Array(0),
    candCost: new Float64Array(0),
    destStart: new Int32Array(0),
    destCount: new Uint16Array(0),
    acqStart: new Int32Array(0),
    acqCount: new Uint16Array(0),
    vacStart: new Int32Array(0),
    vacCount: new Uint16Array(0),
    pool: new Int32Array(0),
    depTo: new Int32Array(0),
    depCell: new Int32Array(0),
    depStart: new Int32Array(0),
    depCount: new Uint16Array(0),
    revTo: new Int32Array(0),
    revCell: new Int32Array(0),
    revStart: new Int32Array(0),
    revFill: new Int32Array(0),
    linkNext: new Int32Array(0),
    linkWho: new Int32Array(0),
    queue: new Int32Array(0),
    stack: new Int32Array(0),
    blocker: new Int32Array(0),
  }
}

let scratch = createScratch()

function grow(next: number, prev: number): number {
  return Math.max(next, prev * 2, 16)
}

function ensureScratch(units: number, cells: number, cands: number, pool: number): void {
  const edges = Math.max(pool, units)
  if (units > scratch.unitCap) {
    const cap = grow(units, scratch.unitCap)
    scratch.unitCap = cap
    scratch.status = new Uint8Array(cap)
    scratch.cand = new Uint16Array(cap)
    scratch.tag = new Uint8Array(cap)
    scratch.reason = new Uint8Array(cap)
    scratch.alive = new Uint8Array(cap)
    scratch.color = new Uint8Array(cap)
    scratch.iterAt = new Uint16Array(cap)
    scratch.priority = new Int32Array(cap)
    scratch.acceptedAt = new Int16Array(cap)
    scratch.originStart = new Int32Array(cap)
    scratch.originCount = new Uint16Array(cap)
    scratch.candStart = new Int32Array(cap)
    scratch.candCount = new Uint16Array(cap)
    scratch.depStart = new Int32Array(cap)
    scratch.depCount = new Uint16Array(cap)
    scratch.revStart = new Int32Array(cap + 1)
    scratch.revFill = new Int32Array(cap + 1)
    scratch.queue = new Int32Array(cap)
    scratch.stack = new Int32Array(cap)
    scratch.blocker = new Int32Array(cap)
  }
  if (cells > scratch.cellCap) {
    const cap = grow(cells, scratch.cellCap)
    scratch.cellCap = cap
    scratch.occ = new Int32Array(cap)
    scratch.claim = new Int32Array(cap)
    scratch.member = new Uint32Array(cap)
    scratch.bestUnit = new Int32Array(cap)
    scratch.bestStamp = new Uint32Array(cap)
    scratch.memberStamp = 1
    scratch.stamp = 1
  }
  if (cands > scratch.candCap) {
    const cap = grow(cands, scratch.candCap)
    scratch.candCap = cap
    scratch.candFail = new Uint8Array(cap)
    scratch.candStay = new Uint8Array(cap)
    scratch.candCost = new Float64Array(cap)
    scratch.destStart = new Int32Array(cap)
    scratch.destCount = new Uint16Array(cap)
    scratch.acqStart = new Int32Array(cap)
    scratch.acqCount = new Uint16Array(cap)
    scratch.vacStart = new Int32Array(cap)
    scratch.vacCount = new Uint16Array(cap)
  }
  if (pool > scratch.poolCap) {
    scratch.poolCap = grow(pool, scratch.poolCap)
    scratch.pool = new Int32Array(scratch.poolCap)
  }
  if (edges > scratch.edgeCap) {
    scratch.edgeCap = grow(edges, scratch.edgeCap)
    scratch.depTo = new Int32Array(scratch.edgeCap)
    scratch.depCell = new Int32Array(scratch.edgeCap)
    scratch.revTo = new Int32Array(scratch.edgeCap)
    scratch.revCell = new Int32Array(scratch.edgeCap)
    scratch.linkNext = new Int32Array(scratch.edgeCap)
    scratch.linkWho = new Int32Array(scratch.edgeCap)
  }
}

function listHas(start: number, count: number, cell: number): boolean {
  const pool = scratch.pool
  const end = start + count
  for (let i = start; i < end; i++) {
    if (pool[i] === cell) return true
  }
  return false
}

function rejectionFor(reason: number): SandRejectedMove['reason'] {
  if (reason === REASON_CONTEST) return 'contested_destination'
  if (reason === REASON_SWAP) return 'direct_swap'
  if (reason === REASON_CYCLE) return 'dependency_cycle'
  return 'stationary_blocker'
}

/**
 * Resolve ranked movement intentions.
 * Live occupancy is not mutated. Accepted moves are a consistent batch:
 * dependency chains settle together, a deferred higher-priority claim keeps its cells,
 * and a lower claim is accepted in the same wave only after that preferred claim is eliminated.
 * Valid input produces a batch whose final footprints do not overlap.
 */
export function resolveSandMovements(
  field: SandBattlefield,
  intentions: readonly SandMovementIntention[],
  options: SandResolverOptions = {},
): SandResolutionResult {
  const n = intentions.length
  const width = field.width
  const height = field.height
  const cellCount = width * height
  if (n === 0 || width <= 0 || height <= 0) {
    return options.diagnostics
      ? {
          accepted: [],
          occupancySafeguardActivations: 0,
          diagnostics: emptyDiagnostics(intentions, 0),
        }
      : { accepted: [], occupancySafeguardActivations: 0 }
  }

  let candTotal = 0
  let poolNeed = 0
  for (let i = 0; i < n; i++) {
    const intention = intentions[i]!
    candTotal += intention.candidates.length
    poolNeed += intention.occupiedCells.length
    for (let c = 0; c < intention.candidates.length; c++) {
      poolNeed += intention.candidates[c]!.destinationCells.length * 3
    }
  }
  ensureScratch(n, cellCount, Math.max(candTotal, 1), Math.max(poolNeed, 1))

  const maxPasses = options.maxPasses ?? DEFAULT_MAX_PASSES
  const diag = options.diagnostics === true
  const rejected: SandRejectedMove[] = []
  const contested: SandContestedDestination[] = []
  const dependencyFailures: { id: SandUnitId; blockedBy: SandUnitId }[] = []
  const stationaryBlockers: { id: SandUnitId; cell: SandCell; blockerId: SandUnitId }[] = []
  const cycles: { ids: SandUnitId[] }[] = []
  const alternativeAttempts: { id: SandUnitId; candidateIndex: number }[] = []
  let rejectedCount = 0
  let stationaryCount = 0
  let contestedCount = 0

  const occ = scratch.occ
  const claim = scratch.claim
  occ.fill(-1, 0, cellCount)
  claim.fill(-1, 0, cellCount)

  const seenIds = new Set<SandUnitId>()
  for (let u = 0; u < n; u++) {
    const id = intentions[u]!.id
    if (seenIds.has(id)) {
      return invalidResult(intentions, 'duplicate-id', diag)
    }
    seenIds.add(id)
  }

  const status = scratch.status
  const cand = scratch.cand
  const tag = scratch.tag
  const reason = scratch.reason
  const alive = scratch.alive
  const priority = scratch.priority
  const acceptedAt = scratch.acceptedAt
  const blocker = scratch.blocker

  for (let u = 0; u < n; u++) {
    status[u] = STATUS_OPEN
    cand[u] = 0
    acceptedAt[u] = -1
    blocker[u] = -1
  }

  const invalidStart = prepareGeometry(field, intentions)
  if (invalidStart) return invalidResult(intentions, invalidStart, diag)

  const idText = new Array<string>(n)
  const anchorX = new Int32Array(n)
  const anchorY = new Int32Array(n)
  const odd = (field.tick & 1) === 1
  for (let u = 0; u < n; u++) {
    idText[u] = String(intentions[u]!.id)
    const anchor = evaluationAnchor(intentions[u]!.occupiedCells, field.tick)
    anchorX[u] = anchor.x
    anchorY[u] = anchor.y
  }
  const order = new Array<number>(n)
  for (let u = 0; u < n; u++) order[u] = u
  order.sort((a, b) => {
    if (anchorX[a] !== anchorX[b]) return anchorX[b]! - anchorX[a]!
    if (anchorY[a] !== anchorY[b]) return odd ? anchorY[b]! - anchorY[a]! : anchorY[a]! - anchorY[b]!
    const ia = idText[a]!
    const ib = idText[b]!
    return ia < ib ? -1 : ia > ib ? 1 : 0
  })
  for (let rank = 0; rank < n; rank++) priority[order[rank]!] = rank

  const indexOf = (cell: number): SandCell => ({ x: cell % width, y: (cell / width) | 0 })

  function recordStatic(u: number, fail: number): void {
    rejectedCount += 1
    if (!diag) return
    const local = cand[u]!
    const reasonName = fail === FAIL_BOUNDS
      ? 'out_of_bounds'
      : fail === FAIL_NAV
        ? 'not_navigable'
        : 'insufficient_budget'
    rejected.push({ id: intentions[u]!.id, candidateIndex: local, reason: reasonName })
    alternativeAttempts.push({ id: intentions[u]!.id, candidateIndex: local })
  }

  function recordAdvance(u: number, why: number): void {
    rejectedCount += 1
    const local = cand[u]!
    if (why === REASON_BLOCKED && blocker[u]! >= 0) {
      stationaryCount += 1
      if (diag) {
        const k = scratch.candStart[u]! + local
        const cell = scratch.acqCount[k]! > 0
          ? indexOf(scratch.pool[scratch.acqStart[k]!]!)
          : intentions[u]!.anchor
        stationaryBlockers.push({
          id: intentions[u]!.id,
          cell,
          blockerId: intentions[blocker[u]!]!.id,
        })
        dependencyFailures.push({
          id: intentions[u]!.id,
          blockedBy: intentions[blocker[u]!]!.id,
        })
      }
    }
    if (why === REASON_CONTEST) {
      const k = scratch.candStart[u]! + local
      if (scratch.acqCount[k]! > 0) {
        const cellIndex = scratch.pool[scratch.acqStart[k]!]!
        const winner = claim[cellIndex]!
        if (winner >= 0 && winner !== u) {
          contestedCount += 1
          if (diag) {
            contested.push({
              cell: indexOf(cellIndex),
              winnerId: intentions[winner]!.id,
              loserId: intentions[u]!.id,
            })
          }
        }
      }
    }
    if (!diag) return
    rejected.push({
      id: intentions[u]!.id,
      candidateIndex: local,
      reason: rejectionFor(why),
      detail: blocker[u]! >= 0 ? String(intentions[blocker[u]!]!.id) : undefined,
    })
    alternativeAttempts.push({ id: intentions[u]!.id, candidateIndex: local })
  }

  function advance(u: number, why: number): void {
    if (why === REASON_CONTEST && options.shouldRemainStationary) {
      const rival = rivalOf(u)
      if (rival >= 0) {
        const local = cand[u]!
        const candidate = intentions[u]!.candidates[local]
        if (
          candidate
          && options.shouldRemainStationary({
            unit: intentions[u]!,
            lostContestTo: intentions[rival]!,
            lostCandidate: candidate,
            winnerProjectedAnchor: anchorOf(rival),
          })
        ) {
          status[u] = STATUS_STAY
          rejectedCount += 1
          if (diag) {
            rejected.push({
              id: intentions[u]!.id,
              candidateIndex: local,
              reason: 'behavior_remain_stationary',
            })
          }
          return
        }
      }
    }
    recordAdvance(u, why)
    cand[u]++
    if (cand[u]! >= scratch.candCount[u]!) status[u] = STATUS_STAY
  }

  function rivalOf(u: number): number {
    const k = scratch.candStart[u]! + cand[u]!
    const end = scratch.acqStart[k]! + scratch.acqCount[k]!
    for (let i = scratch.acqStart[k]!; i < end; i++) {
      const owner = claim[scratch.pool[i]!]!
      if (owner >= 0 && owner !== u) return owner
    }
    return -1
  }

  function anchorOf(u: number): SandCell {
    const k = scratch.candStart[u]! + (status[u] === STATUS_MOVED ? acceptedAt[u]! : cand[u]!)
    const start = scratch.destStart[k]!
    const count = scratch.destCount[k]!
    let best = scratch.pool[start]!
    let bx = best % width
    let by = (best / width) | 0
    for (let i = 1; i < count; i++) {
      const cell = scratch.pool[start + i]!
      const x = cell % width
      const y = (cell / width) | 0
      if (x > bx || (x === bx && y < by)) {
        best = cell
        bx = x
        by = y
      }
    }
    return { x: bx, y: by }
  }

  function laterVacates(u: number, cell: number): boolean {
    const base = scratch.candStart[u]!
    const end = base + scratch.candCount[u]!
    for (let k = base + cand[u]! + 1; k < end; k++) {
      if (scratch.candStay[k] || scratch.candFail[k]) continue
      if (listHas(scratch.vacStart[k]!, scratch.vacCount[k]!, cell)) return true
    }
    return false
  }

  function currentVacates(u: number, cell: number): boolean {
    if (status[u] !== STATUS_OPEN) return false
    const k = scratch.candStart[u]! + cand[u]!
    if (scratch.candStay[k] || scratch.candFail[k]) return false
    return listHas(scratch.vacStart[k]!, scratch.vacCount[k]!, cell)
  }

  function vacatesAccepted(u: number, cell: number): boolean {
    const k = scratch.candStart[u]! + acceptedAt[u]!
    return listHas(scratch.vacStart[k]!, scratch.vacCount[k]!, cell)
  }

  let passCount = 0
  while (passCount < maxPasses) {
    passCount += 1
    let changed = false

    for (let u = 0; u < n; u++) {
      if (status[u] !== STATUS_OPEN) continue
      while (status[u] === STATUS_OPEN) {
        if (cand[u]! >= scratch.candCount[u]!) {
          status[u] = STATUS_STAY
          changed = true
          break
        }
        const k = scratch.candStart[u]! + cand[u]!
        const fail = scratch.candFail[k]!
        if (fail !== FAIL_NONE) {
          recordStatic(u, fail)
          cand[u]++
          changed = true
          continue
        }
        if (scratch.candStay[k]) {
          status[u] = STATUS_STAY
          changed = true
          break
        }
        break
      }
    }

    let open = 0
    for (let u = 0; u < n; u++) if (status[u] === STATUS_OPEN) open += 1
    if (open === 0) break

    tag.fill(TAG_NONE, 0, n)
    reason.fill(REASON_NONE, 0, n)
    let edgeCursor = 0

    for (let u = 0; u < n; u++) {
      scratch.depStart[u] = edgeCursor
      scratch.depCount[u] = 0
      if (status[u] !== STATUS_OPEN) continue
      const k = scratch.candStart[u]! + cand[u]!
      const acqFrom = scratch.acqStart[k]!
      const acqTo = acqFrom + scratch.acqCount[k]!
      let state = TAG_OK
      let why = REASON_NONE
      let blockedBy = -1
      for (let i = acqFrom; i < acqTo; i++) {
        const cell = scratch.pool[i]!
        const claimed = claim[cell]!
        if (claimed >= 0 && claimed !== u) {
          state = TAG_STUCK
          why = REASON_CONTEST
          blockedBy = claimed
          break
        }
        const occupant = occ[cell]!
        if (occupant < 0 || occupant === u) continue
        if (status[occupant] === STATUS_MOVED) {
          if (!vacatesAccepted(occupant, cell)) {
            state = TAG_STUCK
            why = REASON_BLOCKED
            blockedBy = occupant
            break
          }
          continue
        }
        if (status[occupant] === STATUS_STAY) {
          state = TAG_STUCK
          why = REASON_BLOCKED
          blockedBy = occupant
          break
        }
        if (currentVacates(occupant, cell)) {
          scratch.depTo[edgeCursor] = occupant
          scratch.depCell[edgeCursor] = cell
          edgeCursor += 1
          scratch.depCount[u]++
          continue
        }
        if (laterVacates(occupant, cell)) {
          if (state === TAG_OK) state = TAG_DEFER
          continue
        }
        state = TAG_STUCK
        why = REASON_BLOCKED
        blockedBy = occupant
        break
      }
      tag[u] = state
      reason[u] = why
      blocker[u] = blockedBy
    }

    buildReverse(n, edgeCursor)
    markCycles(n, intentions, diag, cycles)
    cascade(n, laterVacates)
    selectWinners(n, laterVacates)

    for (let rank = 0; rank < n; rank++) {
      const u = order[rank]!
      if (!alive[u]) continue
      if (commitMove(u)) {
        changed = true
      } else {
        alive[u] = 0
        reason[u] = REASON_CONTEST
        advance(u, REASON_CONTEST)
        changed = true
      }
    }

    for (let u = 0; u < n; u++) {
      if (status[u] !== STATUS_OPEN) continue
      if (tag[u] === TAG_STUCK || (tag[u] === TAG_OK && !alive[u])) {
        advance(u, reason[u] || REASON_BLOCKED)
        changed = true
      }
    }

    if (!changed) {
      let promoted = false
      for (let u = 0; u < n; u++) {
        if (status[u] !== STATUS_OPEN || tag[u] !== TAG_DEFER) continue
        cand[u]++
        if (cand[u]! >= scratch.candCount[u]!) status[u] = STATUS_STAY
        promoted = true
      }
      if (!promoted) break
    }
  }

  const occupancySafeguardActivations = separateFinalOccupancy(n)
  const accepted: SandResolvedMove[] = []
  for (let rank = 0; rank < n; rank++) {
    const u = order[rank]!
    if (status[u] !== STATUS_MOVED) continue
    const local = acceptedAt[u]!
    const candidate = intentions[u]!.candidates[local]!
    accepted.push({
      id: intentions[u]!.id,
      candidateIndex: local,
      fromCells: intentions[u]!.occupiedCells,
      toCells: candidate.destinationCells,
      movementCost: candidate.movementCost,
    })
  }

  const counts = {
    passCount,
    rejected: rejectedCount,
    stationaryBlockers: stationaryCount,
    contested: contestedCount,
  }
  if (!diag) return { accepted, occupancySafeguardActivations, counts }

  const couldNotMove: SandUnitId[] = []
  for (let u = 0; u < n; u++) {
    if (status[u] === STATUS_MOVED) continue
    const intention = intentions[u]!
    const wanted = intention.candidates.some((_, index) => {
      const k = scratch.candStart[u]! + index
      return scratch.candStay[k] === 0 && scratch.candFail[k] === FAIL_NONE
    })
    if (wanted) couldNotMove.push(intention.id)
  }

  return {
    accepted,
    occupancySafeguardActivations,
    counts,
    diagnostics: {
      passCount,
      submitted: intentions,
      accepted,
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

function prepareGeometry(field: SandBattlefield, intentions: readonly SandMovementIntention[]): SandInputError | null {
  const width = field.width
  const height = field.height
  const member = scratch.member
  let poolCursor = 0
  let candCursor = 0
  const n = intentions.length
  let overlap = false
  const navMover: {
    id: SandNavigationMover['id']
    side: SandNavigationMover['side']
    origin: SandNavigationMover['origin']
    destination: SandNavigationMover['destination']
  } = {
    id: 0,
    side: 0,
    origin: [],
    destination: [],
  }
  for (let u = 0; u < n; u++) {
    const intention = intentions[u]!
    scratch.originStart[u] = poolCursor
    const originCells: number[] = []
    for (let i = 0; i < intention.occupiedCells.length; i++) {
      const cell = intention.occupiedCells[i]!
      if (cell.x < 0 || cell.y < 0 || cell.x >= width || cell.y >= height) continue
      const index = cell.y * width + cell.x
      if (scratch.occ[index] !== -1) overlap = true
      scratch.pool[poolCursor++] = index
      originCells.push(index)
      scratch.occ[index] = u
    }
    scratch.originCount[u] = originCells.length
    scratch.candStart[u] = candCursor

    if (scratch.memberStamp >= 0xfffffffe) {
      member.fill(0)
      scratch.memberStamp = 1
    }

    for (let c = 0; c < intention.candidates.length; c++) {
      const candidate = intention.candidates[c]!
      const k = candCursor++
      scratch.candCost[k] = candidate.movementCost
      const destIndices: number[] = []
      let bounds = false
      for (let i = 0; i < candidate.destinationCells.length; i++) {
        const cell = candidate.destinationCells[i]!
        if (cell.x < 0 || cell.y < 0 || cell.x >= width || cell.y >= height) {
          bounds = true
          continue
        }
        destIndices.push(cell.y * width + cell.x)
      }
      const stay = !bounds && sameFootprint(originCells, destIndices)
      scratch.candStay[k] = stay ? 1 : 0
      scratch.destStart[k] = poolCursor
      for (let i = 0; i < destIndices.length; i++) scratch.pool[poolCursor++] = destIndices[i]!
      scratch.destCount[k] = destIndices.length

      if (stay) {
        scratch.candFail[k] = FAIL_NONE
        scratch.acqStart[k] = poolCursor
        scratch.acqCount[k] = 0
        scratch.vacStart[k] = poolCursor
        scratch.vacCount[k] = 0
        continue
      }

      let fail = FAIL_NONE
      if (candidate.movementCost > intention.movementBudget) fail = FAIL_BUDGET
      else if (bounds || destIndices.length !== candidate.destinationCells.length) fail = FAIL_BOUNDS
      else {
        navMover.id = intention.id
        navMover.side = intention.side
        navMover.origin = intention.occupiedCells
        navMover.destination = candidate.destinationCells
        for (let i = 0; i < candidate.destinationCells.length; i++) {
          if (!field.isNavigable(candidate.destinationCells[i]!, navMover)) {
            fail = FAIL_NAV
            break
          }
        }
      }
      scratch.candFail[k] = fail

      scratch.memberStamp += 1
      const stamp = scratch.memberStamp
      for (let i = 0; i < originCells.length; i++) member[originCells[i]!] = stamp
      scratch.acqStart[k] = poolCursor
      let acq = 0
      for (let i = 0; i < destIndices.length; i++) {
        const index = destIndices[i]!
        if (member[index] !== stamp) {
          scratch.pool[poolCursor++] = index
          acq += 1
        }
      }
      scratch.acqCount[k] = acq

      scratch.memberStamp += 1
      const destStamp = scratch.memberStamp
      for (let i = 0; i < destIndices.length; i++) member[destIndices[i]!] = destStamp
      scratch.vacStart[k] = poolCursor
      let vac = 0
      for (let i = 0; i < originCells.length; i++) {
        const index = originCells[i]!
        if (member[index] !== destStamp) {
          scratch.pool[poolCursor++] = index
          vac += 1
        }
      }
      scratch.vacCount[k] = vac
    }
    scratch.candCount[u] = intention.candidates.length
  }
  return overlap ? 'overlapping-start' : null
}

function sameFootprint(origin: readonly number[], dest: readonly number[]): boolean {
  if (origin.length !== dest.length) return false
  scratch.memberStamp += 1
  const stamp = scratch.memberStamp
  const member = scratch.member
  for (let i = 0; i < origin.length; i++) member[origin[i]!] = stamp
  for (let i = 0; i < dest.length; i++) {
    if (member[dest[i]!] !== stamp) return false
  }
  return true
}

function buildReverse(units: number, edges: number): void {
  const revCount = scratch.revFill
  revCount.fill(0, 0, units)
  for (let e = 0; e < edges; e++) revCount[scratch.depTo[e]!] = (revCount[scratch.depTo[e]!]! + 1)
  scratch.revStart[0] = 0
  for (let u = 0; u < units; u++) {
    scratch.revStart[u + 1] = scratch.revStart[u]! + revCount[u]!
    revCount[u] = scratch.revStart[u]!
  }
  for (let u = 0; u < units; u++) {
    const start = scratch.depStart[u]!
    const end = start + scratch.depCount[u]!
    for (let e = start; e < end; e++) {
      const v = scratch.depTo[e]!
      const at = revCount[v]!
      revCount[v] = at + 1
      scratch.revTo[at] = u
      scratch.revCell[at] = scratch.depCell[e]!
    }
  }
}

function markCycles(
  units: number,
  intentions: readonly SandMovementIntention[],
  diag: boolean,
  cycles: { ids: SandUnitId[] }[],
): void {
  const color = scratch.color
  const stack = scratch.stack
  const iterAt = scratch.iterAt
  const tag = scratch.tag
  const reason = scratch.reason
  color.fill(0, 0, units)
  for (let start = 0; start < units; start++) {
    if (tag[start] !== TAG_OK || color[start] !== 0) continue
    let sp = 0
    stack[0] = start
    color[start] = 1
    iterAt[start] = 0
    while (sp >= 0) {
      const u = stack[sp]!
      const nextEdge = scratch.depStart[u]! + iterAt[u]!
      const end = scratch.depStart[u]! + scratch.depCount[u]!
      if (nextEdge >= end) {
        color[u] = 2
        sp -= 1
        continue
      }
      iterAt[u]++
      const v = scratch.depTo[nextEdge]!
      if (tag[v] !== TAG_OK) continue
      if (color[v] === 1) {
        let from = sp
        while (from > 0 && stack[from] !== v) from -= 1
        const length = sp - from + 1
        const why = length <= 2 ? REASON_SWAP : REASON_CYCLE
        if (diag) {
          const ids: SandUnitId[] = []
          for (let i = from; i <= sp; i++) ids.push(intentions[stack[i]!]!.id)
          cycles.push({ ids })
        }
        for (let i = from; i <= sp; i++) {
          const node = stack[i]!
          tag[node] = TAG_STUCK
          reason[node] = why
        }
        continue
      }
      if (color[v] === 0) {
        color[v] = 1
        iterAt[v] = 0
        sp += 1
        stack[sp] = v
      }
    }
  }
}

function cascade(units: number, laterVacates: (u: number, cell: number) => boolean): void {
  const tag = scratch.tag
  const reason = scratch.reason
  const blocker = scratch.blocker
  const queue = scratch.queue
  let qt = 0
  for (let u = 0; u < units; u++) {
    if (tag[u] === TAG_STUCK) queue[qt++] = u
  }
  let qh = 0
  let deferQt = 0
  const deferQ = scratch.stack
  while (qh < qt) {
    const v = queue[qh++]!
    const from = scratch.revStart[v]!
    const to = scratch.revStart[v + 1]!
    for (let e = from; e < to; e++) {
      const u = scratch.revTo[e]!
      if (tag[u] !== TAG_OK) continue
      const cell = scratch.revCell[e]!
      if (laterVacates(v, cell)) {
        tag[u] = TAG_DEFER
        deferQ[deferQt++] = u
      } else {
        tag[u] = TAG_STUCK
        reason[u] = REASON_BLOCKED
        blocker[u] = v
        queue[qt++] = u
      }
    }
  }
  let dh = 0
  while (dh < deferQt) {
    const v = deferQ[dh++]!
    const from = scratch.revStart[v]!
    const to = scratch.revStart[v + 1]!
    for (let e = from; e < to; e++) {
      const u = scratch.revTo[e]!
      if (tag[u] !== TAG_OK) continue
      tag[u] = TAG_DEFER
      deferQ[deferQt++] = u
    }
  }
}

const LABEL_WAIT = 0
const LABEL_IN = 1
const LABEL_OUT = 2

/**
 * Labels the current wave.
 * A unit becomes IN only when every dependency is IN and no higher-priority claim on its cells is still open.
 * Deferred higher-priority claims stay open, so a lower claim cannot commit early.
 * A higher claim that loses a dependency becomes OUT, which lets the next claimant become IN in the same wave.
 * Each unit changes label at most once.
 */
function selectWinners(units: number, laterVacates: (u: number, cell: number) => boolean): void {
  const tag = scratch.tag
  const label = scratch.color
  const priority = scratch.priority
  const head = scratch.bestUnit
  const headStamp = scratch.bestStamp
  const linkNext = scratch.linkNext
  const linkWho = scratch.linkWho
  const queue = scratch.queue
  const inQueue = scratch.iterAt
  label.fill(LABEL_WAIT, 0, units)
  inQueue.fill(0, 0, units)

  scratch.stamp += 1
  if (scratch.stamp === 0xffffffff) {
    headStamp.fill(0)
    scratch.stamp = 1
  }
  const stamp = scratch.stamp
  let link = 0
  for (let u = 0; u < units; u++) {
    if (tag[u] !== TAG_OK && tag[u] !== TAG_DEFER) continue
    const k = scratch.candStart[u]! + scratch.cand[u]!
    const from = scratch.acqStart[k]!
    const to = from + scratch.acqCount[k]!
    for (let i = from; i < to; i++) {
      const cell = scratch.pool[i]!
      if (headStamp[cell] !== stamp) {
        headStamp[cell] = stamp
        head[cell] = -1
      }
      linkWho[link] = u
      linkNext[link] = head[cell]!
      head[cell] = link
      link += 1
    }
  }

  const acquiredOf = (u: number): { from: number; to: number } => {
    const k = scratch.candStart[u]! + scratch.cand[u]!
    const from = scratch.acqStart[k]!
    return { from, to: from + scratch.acqCount[k]! }
  }

  const higherClaims = (u: number, wantIn: boolean): boolean => {
    const span = acquiredOf(u)
    for (let i = span.from; i < span.to; i++) {
      const cell = scratch.pool[i]!
      if (headStamp[cell] !== stamp) continue
      for (let e = head[cell]!; e !== -1; e = linkNext[e]!) {
        const other = linkWho[e]!
        if (other === u || priority[other]! >= priority[u]!) continue
        if (tag[other] === TAG_DEFER) return true
        if (tag[other] !== TAG_OK) continue
        if (wantIn) {
          if (label[other] === LABEL_IN) return true
        } else if (label[other] !== LABEL_OUT) {
          return true
        }
      }
    }
    return false
  }

  const dependencyState = (u: number): 'in' | 'out' | 'wait' => {
    const start = scratch.depStart[u]!
    const end = start + scratch.depCount[u]!
    let waiting = false
    for (let e = start; e < end; e++) {
      const dep = scratch.depTo[e]!
      const cell = scratch.depCell[e]!
      if (scratch.status[dep] === STATUS_MOVED) {
        const accepted = scratch.candStart[dep]! + scratch.acceptedAt[dep]!
        if (!listHas(scratch.vacStart[accepted]!, scratch.vacCount[accepted]!, cell)) return 'out'
        continue
      }
      if (label[dep] === LABEL_OUT) {
        if (laterVacates(dep, cell)) {
          waiting = true
          continue
        }
        scratch.blocker[u] = dep
        return 'out'
      }
      if (label[dep] === LABEL_IN) continue
      waiting = true
    }
    return waiting ? 'wait' : 'in'
  }

  let qh = 0
  let qt = 0
  const qCap = queue.length
  const enqueue = (u: number): void => {
    if (tag[u] !== TAG_OK || label[u] !== LABEL_WAIT || inQueue[u]) return
    inQueue[u] = 1
    queue[qt % qCap] = u
    qt += 1
  }
  const wakeNeighbors = (u: number): void => {
    const span = acquiredOf(u)
    for (let i = span.from; i < span.to; i++) {
      const cell = scratch.pool[i]!
      if (headStamp[cell] !== stamp) continue
      for (let e = head[cell]!; e !== -1; e = linkNext[e]!) enqueue(linkWho[e]!)
    }
    const from = scratch.revStart[u]!
    const to = scratch.revStart[u + 1]!
    for (let e = from; e < to; e++) enqueue(scratch.revTo[e]!)
  }

  for (let u = 0; u < units; u++) enqueue(u)
  while (qh < qt) {
    const u = queue[qh % qCap]!
    qh += 1
    inQueue[u] = 0
    if (tag[u] !== TAG_OK || label[u] !== LABEL_WAIT) continue
    const deps = dependencyState(u)
    if (deps === 'out' || higherClaims(u, true)) {
      label[u] = LABEL_OUT
      scratch.reason[u] = deps === 'out' && !higherClaims(u, true) ? REASON_BLOCKED : REASON_CONTEST
      wakeNeighbors(u)
      continue
    }
    if (deps === 'in' && !higherClaims(u, false)) {
      label[u] = LABEL_IN
      wakeNeighbors(u)
    }
  }

  for (let u = 0; u < units; u++) {
    scratch.alive[u] = label[u] === LABEL_IN ? 1 : 0
    if (tag[u] === TAG_OK && label[u] === LABEL_WAIT) tag[u] = TAG_DEFER
  }
}

/** Drops a mover when a finished footprint would share a cell, so the returned batch is disjoint. */
function separateFinalOccupancy(units: number): number {
  let drops = 0
  const owner = scratch.bestUnit
  const stampOf = scratch.bestStamp
  const pool = scratch.pool
  for (let guard = 0; guard < units; guard++) {
    scratch.stamp += 1
    if (scratch.stamp === 0xffffffff) {
      stampOf.fill(0)
      scratch.stamp = 1
    }
    const stamp = scratch.stamp
    let conflict = -1
    let conflictWith = -1
    for (let u = 0; u < units; u++) {
      const moved = scratch.status[u] === STATUS_MOVED
      const k = scratch.candStart[u]! + (moved ? scratch.acceptedAt[u]! : 0)
      const from = moved ? scratch.destStart[k]! : scratch.originStart[u]!
      const count = moved ? scratch.destCount[k]! : scratch.originCount[u]!
      for (let i = 0; i < count; i++) {
        const cell = pool[from + i]!
        if (stampOf[cell] !== stamp) {
          stampOf[cell] = stamp
          owner[cell] = u
          continue
        }
        if (owner[cell] === u) continue
        conflict = u
        conflictWith = owner[cell]!
        break
      }
      if (conflict >= 0) break
    }
    if (conflict < 0) return drops
    const conflictMoved = scratch.status[conflict] === STATUS_MOVED
    const otherMoved = scratch.status[conflictWith] === STATUS_MOVED
    const drop = conflictMoved && !otherMoved
      ? conflict
      : otherMoved && !conflictMoved
        ? conflictWith
        : scratch.priority[conflict]! > scratch.priority[conflictWith]!
          ? conflict
          : conflictWith
    scratch.status[drop] = STATUS_STAY
    scratch.acceptedAt[drop] = -1
    drops += 1
  }
  return drops
}

function invalidResult(
  intentions: readonly SandMovementIntention[],
  invalidReason: SandInputError,
  diag: boolean,
): SandResolutionResult {
  if (!diag) return { accepted: [], invalidReason, occupancySafeguardActivations: 0 }
  return {
    accepted: [],
    invalidReason,
    occupancySafeguardActivations: 0,
    diagnostics: emptyDiagnostics(intentions, 0),
  }
}

function commitMove(u: number): boolean {
  const k = scratch.candStart[u]! + scratch.cand[u]!
  const from = scratch.destStart[k]!
  const to = from + scratch.destCount[k]!
  const claim = scratch.claim
  const pool = scratch.pool
  for (let i = from; i < to; i++) {
    const owner = claim[pool[i]!]!
    if (owner >= 0 && owner !== u) return false
  }
  for (let i = from; i < to; i++) claim[pool[i]!] = u
  scratch.status[u] = STATUS_MOVED
  scratch.acceptedAt[u] = scratch.cand[u]!
  return true
}

function emptyDiagnostics(
  intentions: readonly SandMovementIntention[],
  passCount: number,
): NonNullable<SandResolutionResult['diagnostics']> {
  return {
    passCount,
    submitted: intentions,
    accepted: [],
    rejected: [],
    contested: [],
    dependencyFailures: [],
    stationaryBlockers: [],
    cycles: [],
    alternativeAttempts: [],
    couldNotMove: [],
  }
}

/** One id per cell after accepted moves. Use {@link placementOverlaps} to detect a shared cell. */
export function projectOccupancy(
  intentions: readonly SandMovementIntention[],
  accepted: readonly SandResolvedMove[],
): Map<string, SandUnitId> {
  const acceptedMap = new Map(accepted.map((move) => [move.id, move]))
  const occ = new Map<string, SandUnitId>()
  for (const intention of intentions) {
    const move = acceptedMap.get(intention.id)
    const cells = move ? move.toCells : intention.occupiedCells
    for (const cell of cells) occ.set(cellKey(cell), intention.id)
  }
  return occ
}

/** Cells claimed by more than one unit after accepted moves, or in the original footprints of units that did not move. */
export function placementOverlaps(
  intentions: readonly SandMovementIntention[],
  accepted: readonly SandResolvedMove[],
): string[] {
  const acceptedMap = new Map(accepted.map((move) => [move.id, move]))
  const occ = new Map<string, SandUnitId>()
  const overlaps: string[] = []
  for (const intention of intentions) {
    const move = acceptedMap.get(intention.id)
    const cells = move ? move.toCells : intention.occupiedCells
    for (const cell of cells) {
      const key = cellKey(cell)
      const prev = occ.get(key)
      if (prev !== undefined && prev !== intention.id) overlaps.push(key)
      else occ.set(key, intention.id)
    }
  }
  return overlaps
}
