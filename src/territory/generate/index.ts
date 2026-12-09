export { generateParcel, generateParcelDetailed } from './parcel'
export type { ParcelResult } from './parcel'
export { generateStartingTerritory, generateStartingTerritoryDetailed, acceptanceViolations } from './starting'
export type { StartingTerritoryResult } from './starting'
export { feasibleStartingSizes, validateParcelParams, validateStartingParams } from './params'
export { compositionViolations, buildCountConstraints, solveCounts, minCount, maxCount } from './composition'
export type { CountConstraints } from './composition'
export { measureParcel, measureTerritory } from './metrics'
export type { ParcelMetrics, TerrainCounts, TerritoryMetrics } from './metrics'
export { DEFAULT_MAX_ATTEMPTS, MAX_WEIGHT, PARCEL_SHAPE_KINDS, TerritoryGenerationError } from './types'
export type {
  CompositionConstraints,
  GenerationCheck,
  GenerationErrorCode,
  ParcelBuildableParams,
  ParcelParams,
  ParcelRectRequirement,
  ParcelShapeKind,
  ParcelShapeParams,
  StartingAcceptance,
  StartingBuildableParams,
  StartingShapeParams,
  StartingTerritoryParams,
  TerrainGroupConstraint,
  TerrainParams,
  TerrainWeights,
  TileRange,
} from './types'
