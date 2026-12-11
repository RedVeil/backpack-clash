export const GRID = 30

/** 0 = east (front), 1 = south, 2 = west, 3 = north */
export type Facing = 0 | 1 | 2 | 3

export type UnitKind =
  | 'guard'
  | 'raider'
  | 'pikeman'
  | 'archer'
  | 'crossbow'
  | 'longbow'
  | 'skirmisher'
  | 'lightCav'
  | 'heavyCav'
  | 'horseArcher'
  | 'ram'
  | 'catapult'
  | 'ballista'

export type UnitRole = 'hq' | 'raid' | 'assault' | 'ranged' | 'siege' | 'antiCav'

/** Path / target brain for a unit kind. */
export type UnitOrder = 'smash' | 'rush' | 'hunt' | 'loot' | 'siege'

export type UnitAttackKind = 'melee' | 'ranged'

export type UnitDef = {
  hp: number
  damage: number
  interval: number
  speed: number
  role: UnitRole
  order: UnitOrder
  /** Interrupt march to fight a foe in engage range. */
  peelToUnits: boolean
  /** Allowed to assault buildings (hunt still waits until no foes remain). */
  attackBuildings: boolean
  /** Logical cells of damage reach. Provisional 14×14 city values; rescale after E02.9. */
  attackRange: number
  /** Tiles before peeling to a foe. Independent of attackRange. */
  acquisitionRange: number
  attackKind: UnitAttackKind
  label: string
}

export const FACE_DELTA: Record<Facing, { dx: number; dy: number }> = {
  0: { dx: 1, dy: 0 },
  1: { dx: 0, dy: 1 },
  2: { dx: -1, dy: 0 },
  3: { dx: 0, dy: -1 },
}

type BuildingDef = {
  cost: number
  hp: number
  shape: 'rect'
  w: number
  h: number
  loot: number
  scars: boolean
  /** Gold paid when a military spawn pulse fires. */
  upkeep?: number
  /** Seconds between pulses. */
  interval?: number
  /** Gold granted per eco pulse. */
  goldPulse?: number
  /** Unit kind released by a military pulse. */
  spawns?: UnitKind
  /** How many of that unit a completed pulse files out. Missing means 1. */
  spawnCount?: number
  range?: number
  damage?: number
  /** Label for HUD. */
  label: string
  base?: boolean
  upgradeOf?: string
}

export const balance = {
  grid: GRID,
  startGold: 80,
  stipend: 12,
  scarYield: 0.75,
  winsToEnd: 10,
  lossesToEnd: 3,
  keepOrigin: { x: 6, y: 6 },
  shop: {
    moveFeeFraction: 0.2,
  },
  fight: {
    tick: 0.05,
    duration: 75,
    /** @deprecated prefer smashBreakCost; kept for older references. */
    breakCost: 4,
    /** Enemy-building step cost on smash / siege fields. */
    smashBreakCost: 4,
    /** Enemy-building step cost on loot fields (skirt when possible). */
    avoidBreakCost: 1000,
    neutralTiles: 8,
    unitSize: 0.85,
    engageRange: 3,
    rangedEngageRange: 7,
    meleeRange: 2.5,
    towerNeutralReach: 2,
  },
  upgrades: {
    farm: [
      { into: 'plantation' as const, cost: 22 },
      { into: 'ranch' as const, cost: 22 },
      { into: 'supplyDepot' as const, cost: 22 },
    ],
    market: [
      { into: 'tradingPost' as const, cost: 26 },
      { into: 'treasury' as const, cost: 26 },
      { into: 'merchantGuild' as const, cost: 26 },
    ],
    smithy: [
      { into: 'armoury' as const, cost: 24 },
      { into: 'weaponsmith' as const, cost: 24 },
      { into: 'engineeringWorkshop' as const, cost: 24 },
    ],
    barracks: [
      { into: 'guardhouse' as const, cost: 32 },
      { into: 'raiderCamp' as const, cost: 32 },
      { into: 'pikemenCamp' as const, cost: 32 },
    ],
    archery: [
      { into: 'crossbowmen' as const, cost: 34 },
      { into: 'longbowmen' as const, cost: 34 },
      { into: 'skirmishers' as const, cost: 34 },
    ],
    stables: [
      { into: 'heavyCavalry' as const, cost: 38 },
      { into: 'lightCavalry' as const, cost: 38 },
      { into: 'mountedArchers' as const, cost: 38 },
    ],
    workshop: [
      { into: 'catapultWorks' as const, cost: 40 },
      { into: 'batteringRam' as const, cost: 40 },
      { into: 'siegeBallista' as const, cost: 40 },
    ],
    tower: [
      { into: 'archerTower' as const, cost: 30 },
      { into: 'cannon' as const, cost: 30 },
      { into: 'mortar' as const, cost: 30 },
    ],
    magicTower: [
      { into: 'frostTower' as const, cost: 36 },
      { into: 'flameTower' as const, cost: 36 },
      { into: 'lightningTower' as const, cost: 36 },
    ],
    temple: [
      { into: 'hospital' as const, cost: 28 },
      { into: 'warShrine' as const, cost: 28 },
      { into: 'sanctuary' as const, cost: 28 },
    ],
  },
  units: {
    guard: {
      hp: 55,
      damage: 10,
      interval: 1.0,
      speed: 9,
      role: 'hq' as UnitRole,
      order: 'smash' as UnitOrder,
      peelToUnits: true,
      attackBuildings: true,
      attackRange: 1,
      acquisitionRange: 3,
      attackKind: 'melee' as UnitAttackKind,
      label: 'Guard',
    },
    raider: {
      hp: 40,
      damage: 9,
      interval: 0.9,
      speed: 11,
      role: 'raid' as UnitRole,
      order: 'loot' as UnitOrder,
      peelToUnits: true,
      attackBuildings: true,
      attackRange: 1,
      acquisitionRange: 3,
      attackKind: 'melee' as UnitAttackKind,
      label: 'Raider',
    },
    pikeman: {
      hp: 60,
      damage: 11,
      interval: 1.1,
      speed: 8,
      role: 'antiCav' as UnitRole,
      order: 'smash' as UnitOrder,
      peelToUnits: true,
      attackBuildings: true,
      attackRange: 2,
      acquisitionRange: 3,
      attackKind: 'melee' as UnitAttackKind,
      label: 'Pikeman',
    },
    archer: {
      hp: 35,
      damage: 8,
      interval: 1.2,
      speed: 8.4,
      role: 'ranged' as UnitRole,
      order: 'hunt' as UnitOrder,
      peelToUnits: true,
      attackBuildings: true,
      attackRange: 4,
      acquisitionRange: 7,
      attackKind: 'ranged' as UnitAttackKind,
      label: 'Archer',
    },
    crossbow: {
      hp: 40,
      damage: 14,
      interval: 1.5,
      speed: 7.6,
      role: 'ranged' as UnitRole,
      order: 'hunt' as UnitOrder,
      peelToUnits: true,
      attackBuildings: true,
      attackRange: 5,
      acquisitionRange: 7,
      attackKind: 'ranged' as UnitAttackKind,
      label: 'Crossbow',
    },
    longbow: {
      hp: 32,
      damage: 10,
      interval: 1.3,
      speed: 8,
      role: 'ranged' as UnitRole,
      order: 'hunt' as UnitOrder,
      peelToUnits: true,
      attackBuildings: true,
      attackRange: 6,
      acquisitionRange: 7,
      attackKind: 'ranged' as UnitAttackKind,
      label: 'Longbow',
    },
    skirmisher: {
      hp: 30,
      damage: 7,
      interval: 1.0,
      speed: 10.4,
      role: 'raid' as UnitRole,
      order: 'loot' as UnitOrder,
      peelToUnits: true,
      attackBuildings: true,
      attackRange: 2,
      acquisitionRange: 3,
      attackKind: 'ranged' as UnitAttackKind,
      label: 'Skirmisher',
    },
    lightCav: {
      hp: 45,
      damage: 11,
      interval: 1.0,
      speed: 13,
      role: 'hq' as UnitRole,
      order: 'rush' as UnitOrder,
      peelToUnits: true,
      attackBuildings: true,
      attackRange: 1,
      acquisitionRange: 3,
      attackKind: 'melee' as UnitAttackKind,
      label: 'Light Cav',
    },
    heavyCav: {
      hp: 70,
      damage: 14,
      interval: 1.2,
      speed: 11,
      role: 'assault' as UnitRole,
      order: 'smash' as UnitOrder,
      peelToUnits: true,
      attackBuildings: true,
      attackRange: 1,
      acquisitionRange: 3,
      attackKind: 'melee' as UnitAttackKind,
      label: 'Heavy Cav',
    },
    horseArcher: {
      hp: 38,
      damage: 8,
      interval: 1.1,
      speed: 12,
      role: 'ranged' as UnitRole,
      order: 'hunt' as UnitOrder,
      peelToUnits: true,
      attackBuildings: true,
      attackRange: 4,
      acquisitionRange: 7,
      attackKind: 'ranged' as UnitAttackKind,
      label: 'Horse Archer',
    },
    ram: {
      hp: 90,
      damage: 25,
      interval: 2.0,
      speed: 6.4,
      role: 'siege' as UnitRole,
      order: 'siege' as UnitOrder,
      peelToUnits: false,
      attackBuildings: true,
      attackRange: 1,
      acquisitionRange: 3,
      attackKind: 'melee' as UnitAttackKind,
      label: 'Ram',
    },
    catapult: {
      hp: 55,
      damage: 30,
      interval: 2.5,
      speed: 5.6,
      role: 'siege' as UnitRole,
      order: 'siege' as UnitOrder,
      peelToUnits: false,
      attackBuildings: true,
      attackRange: 9,
      acquisitionRange: 7,
      attackKind: 'ranged' as UnitAttackKind,
      label: 'Catapult',
    },
    ballista: {
      hp: 50,
      damage: 35,
      interval: 2.8,
      speed: 5.2,
      role: 'siege' as UnitRole,
      order: 'siege' as UnitOrder,
      peelToUnits: true,
      attackBuildings: true,
      attackRange: 8,
      acquisitionRange: 7,
      attackKind: 'ranged' as UnitAttackKind,
      label: 'Ballista',
    },
  } satisfies Record<UnitKind, UnitDef>,
  buildings: {
    keep: {
      cost: 0,
      hp: 800,
      shape: 'rect' as const,
      w: 8,
      h: 8,
      loot: 0,
      scars: false,
      label: 'City Center',
    },
    wall: {
      cost: 4,
      hp: 220,
      shape: 'rect' as const,
      w: 2,
      h: 2,
      loot: 0,
      scars: false,
      label: 'Wall',
      base: true,
    },
    farm: {
      cost: 18,
      hp: 140,
      shape: 'rect' as const,
      w: 4,
      h: 4,
      loot: 8,
      scars: true,
      interval: 4.0,
      goldPulse: 6,
      label: 'Farm',
      base: true,
    },
    plantation: {
      cost: 0,
      hp: 150,
      shape: 'rect' as const,
      w: 4,
      h: 4,
      loot: 10,
      scars: true,
      interval: 4.0,
      goldPulse: 9,
      label: 'Plantation',
      upgradeOf: 'farm' as const,
    },
    ranch: {
      cost: 0,
      hp: 150,
      shape: 'rect' as const,
      w: 4,
      h: 4,
      loot: 10,
      scars: true,
      interval: 3.5,
      goldPulse: 7,
      label: 'Ranch',
      upgradeOf: 'farm' as const,
    },
    supplyDepot: {
      cost: 0,
      hp: 180,
      shape: 'rect' as const,
      w: 4,
      h: 4,
      loot: 10,
      scars: true,
      interval: 5.0,
      goldPulse: 5,
      label: 'Supply Depot',
      upgradeOf: 'farm' as const,
    },
    market: {
      cost: 22,
      hp: 130,
      shape: 'rect' as const,
      w: 4,
      h: 4,
      loot: 8,
      scars: true,
      interval: 5.0,
      goldPulse: 8,
      label: 'Market',
      base: true,
    },
    tradingPost: {
      cost: 0,
      hp: 140,
      shape: 'rect' as const,
      w: 4,
      h: 4,
      loot: 10,
      scars: true,
      interval: 4.5,
      goldPulse: 11,
      label: 'Trading Post',
      upgradeOf: 'market' as const,
    },
    treasury: {
      cost: 0,
      hp: 200,
      shape: 'rect' as const,
      w: 4,
      h: 4,
      loot: 10,
      scars: true,
      interval: 6.0,
      goldPulse: 7,
      label: 'Treasury',
      upgradeOf: 'market' as const,
    },
    merchantGuild: {
      cost: 0,
      hp: 140,
      shape: 'rect' as const,
      w: 4,
      h: 4,
      loot: 10,
      scars: true,
      interval: 5.0,
      goldPulse: 10,
      label: 'Merchant Guild',
      upgradeOf: 'market' as const,
    },
    smithy: {
      cost: 20,
      hp: 160,
      shape: 'rect' as const,
      w: 4,
      h: 4,
      loot: 6,
      scars: true,
      interval: 6.0,
      label: 'Smithy',
      base: true,
    },
    armoury: {
      cost: 0,
      hp: 170,
      shape: 'rect' as const,
      w: 4,
      h: 4,
      loot: 6,
      scars: true,
      interval: 6.0,
      label: 'Armoury',
      upgradeOf: 'smithy' as const,
    },
    weaponsmith: {
      cost: 0,
      hp: 170,
      shape: 'rect' as const,
      w: 4,
      h: 4,
      loot: 6,
      scars: true,
      interval: 6.0,
      label: 'Weaponsmith',
      upgradeOf: 'smithy' as const,
    },
    engineeringWorkshop: {
      cost: 0,
      hp: 170,
      shape: 'rect' as const,
      w: 4,
      h: 4,
      loot: 6,
      scars: true,
      interval: 6.0,
      label: 'Engineering Workshop',
      upgradeOf: 'smithy' as const,
    },
    barracks: {
      cost: 28,
      hp: 220,
      shape: 'rect' as const,
      w: 4,
      h: 6,
      loot: 5,
      scars: true,
      interval: 3.0,
      upkeep: 2,
      spawns: 'guard' as UnitKind,
      spawnCount: 1,
      label: 'Barracks',
      base: true,
    },
    guardhouse: {
      cost: 0,
      hp: 240,
      shape: 'rect' as const,
      w: 4,
      h: 6,
      loot: 5,
      scars: true,
      interval: 2.8,
      upkeep: 2,
      spawns: 'guard' as UnitKind,
      spawnCount: 1,
      label: 'Guardhouse',
      upgradeOf: 'barracks' as const,
    },
    raiderCamp: {
      cost: 0,
      hp: 200,
      shape: 'rect' as const,
      w: 4,
      h: 6,
      loot: 5,
      scars: true,
      interval: 3.2,
      upkeep: 2,
      spawns: 'raider' as UnitKind,
      spawnCount: 1,
      label: 'Raider Camp',
      upgradeOf: 'barracks' as const,
    },
    pikemenCamp: {
      cost: 0,
      hp: 230,
      shape: 'rect' as const,
      w: 4,
      h: 6,
      loot: 5,
      scars: true,
      interval: 3.0,
      upkeep: 2,
      spawns: 'pikeman' as UnitKind,
      spawnCount: 1,
      label: 'Pikemen Camp',
      upgradeOf: 'barracks' as const,
    },
    archery: {
      cost: 30,
      hp: 200,
      shape: 'rect' as const,
      w: 4,
      h: 6,
      loot: 5,
      scars: true,
      interval: 3.5,
      upkeep: 2,
      spawns: 'archer' as UnitKind,
      spawnCount: 1,
      label: 'Archery Range',
      base: true,
    },
    crossbowmen: {
      cost: 0,
      hp: 210,
      shape: 'rect' as const,
      w: 4,
      h: 6,
      loot: 5,
      scars: true,
      interval: 3.6,
      upkeep: 2,
      spawns: 'crossbow' as UnitKind,
      spawnCount: 1,
      label: 'Crossbowmen',
      upgradeOf: 'archery' as const,
    },
    longbowmen: {
      cost: 0,
      hp: 190,
      shape: 'rect' as const,
      w: 4,
      h: 6,
      loot: 5,
      scars: true,
      interval: 3.8,
      upkeep: 2,
      spawns: 'longbow' as UnitKind,
      spawnCount: 1,
      label: 'Longbowmen',
      upgradeOf: 'archery' as const,
    },
    skirmishers: {
      cost: 0,
      hp: 180,
      shape: 'rect' as const,
      w: 4,
      h: 6,
      loot: 5,
      scars: true,
      interval: 3.0,
      upkeep: 2,
      spawns: 'skirmisher' as UnitKind,
      spawnCount: 1,
      label: 'Skirmishers',
      upgradeOf: 'archery' as const,
    },
    stables: {
      cost: 34,
      hp: 210,
      shape: 'rect' as const,
      w: 4,
      h: 6,
      loot: 5,
      scars: true,
      interval: 4.0,
      upkeep: 2,
      spawns: 'lightCav' as UnitKind,
      spawnCount: 1,
      label: 'Stables',
      base: true,
    },
    heavyCavalry: {
      cost: 0,
      hp: 230,
      shape: 'rect' as const,
      w: 4,
      h: 6,
      loot: 5,
      scars: true,
      interval: 4.5,
      upkeep: 3,
      spawns: 'heavyCav' as UnitKind,
      spawnCount: 1,
      label: 'Heavy Cavalry',
      upgradeOf: 'stables' as const,
    },
    lightCavalry: {
      cost: 0,
      hp: 200,
      shape: 'rect' as const,
      w: 4,
      h: 6,
      loot: 5,
      scars: true,
      interval: 3.6,
      upkeep: 2,
      spawns: 'lightCav' as UnitKind,
      spawnCount: 1,
      label: 'Light Cavalry',
      upgradeOf: 'stables' as const,
    },
    mountedArchers: {
      cost: 0,
      hp: 190,
      shape: 'rect' as const,
      w: 4,
      h: 6,
      loot: 5,
      scars: true,
      interval: 4.0,
      upkeep: 2,
      spawns: 'horseArcher' as UnitKind,
      spawnCount: 1,
      label: 'Mounted Archers',
      upgradeOf: 'stables' as const,
    },
    workshop: {
      cost: 36,
      hp: 240,
      shape: 'rect' as const,
      w: 4,
      h: 6,
      loot: 5,
      scars: true,
      interval: 6.0,
      upkeep: 3,
      spawns: 'ram' as UnitKind,
      spawnCount: 1,
      label: 'Workshop',
      base: true,
    },
    catapultWorks: {
      cost: 0,
      hp: 220,
      shape: 'rect' as const,
      w: 4,
      h: 6,
      loot: 5,
      scars: true,
      interval: 7.0,
      upkeep: 3,
      spawns: 'catapult' as UnitKind,
      spawnCount: 1,
      label: 'Catapult',
      upgradeOf: 'workshop' as const,
    },
    batteringRam: {
      cost: 0,
      hp: 260,
      shape: 'rect' as const,
      w: 4,
      h: 6,
      loot: 5,
      scars: true,
      interval: 6.5,
      upkeep: 3,
      spawns: 'ram' as UnitKind,
      spawnCount: 1,
      label: 'Battering Ram',
      upgradeOf: 'workshop' as const,
    },
    siegeBallista: {
      cost: 0,
      hp: 230,
      shape: 'rect' as const,
      w: 4,
      h: 6,
      loot: 5,
      scars: true,
      interval: 7.5,
      upkeep: 3,
      spawns: 'ballista' as UnitKind,
      spawnCount: 1,
      label: 'Siege Ballista',
      upgradeOf: 'workshop' as const,
    },
    tower: {
      cost: 26,
      hp: 280,
      shape: 'rect' as const,
      w: 4,
      h: 4,
      loot: 0,
      scars: false,
      interval: 1.2,
      range: 12,
      damage: 14,
      label: 'Tower',
      base: true,
    },
    archerTower: {
      cost: 0,
      hp: 280,
      shape: 'rect' as const,
      w: 4,
      h: 4,
      loot: 0,
      scars: false,
      interval: 1.0,
      range: 14,
      damage: 12,
      label: 'Archer Tower',
      upgradeOf: 'tower' as const,
    },
    cannon: {
      cost: 0,
      hp: 300,
      shape: 'rect' as const,
      w: 4,
      h: 4,
      loot: 0,
      scars: false,
      interval: 1.8,
      range: 10,
      damage: 28,
      label: 'Cannon',
      upgradeOf: 'tower' as const,
    },
    mortar: {
      cost: 0,
      hp: 260,
      shape: 'rect' as const,
      w: 4,
      h: 4,
      loot: 0,
      scars: false,
      interval: 2.4,
      range: 16,
      damage: 22,
      label: 'Mortar',
      upgradeOf: 'tower' as const,
    },
    magicTower: {
      cost: 32,
      hp: 240,
      shape: 'rect' as const,
      w: 4,
      h: 4,
      loot: 0,
      scars: false,
      interval: 1.5,
      range: 12,
      damage: 16,
      label: 'Magic Tower',
      base: true,
    },
    frostTower: {
      cost: 0,
      hp: 240,
      shape: 'rect' as const,
      w: 4,
      h: 4,
      loot: 0,
      scars: false,
      interval: 1.6,
      range: 12,
      damage: 12,
      label: 'Frost Tower',
      upgradeOf: 'magicTower' as const,
    },
    flameTower: {
      cost: 0,
      hp: 240,
      shape: 'rect' as const,
      w: 4,
      h: 4,
      loot: 0,
      scars: false,
      interval: 1.4,
      range: 12,
      damage: 18,
      label: 'Flame Tower',
      upgradeOf: 'magicTower' as const,
    },
    lightningTower: {
      cost: 0,
      hp: 240,
      shape: 'rect' as const,
      w: 4,
      h: 4,
      loot: 0,
      scars: false,
      interval: 2.0,
      range: 12,
      damage: 30,
      label: 'Lightning Tower',
      upgradeOf: 'magicTower' as const,
    },
    temple: {
      cost: 24,
      hp: 200,
      shape: 'rect' as const,
      w: 4,
      h: 4,
      loot: 6,
      scars: true,
      interval: 5.0,
      label: 'Temple',
      base: true,
    },
    hospital: {
      cost: 0,
      hp: 210,
      shape: 'rect' as const,
      w: 4,
      h: 4,
      loot: 6,
      scars: true,
      interval: 5.0,
      label: 'Hospital',
      upgradeOf: 'temple' as const,
    },
    warShrine: {
      cost: 0,
      hp: 210,
      shape: 'rect' as const,
      w: 4,
      h: 4,
      loot: 6,
      scars: true,
      interval: 5.0,
      label: 'War Shrine',
      upgradeOf: 'temple' as const,
    },
    sanctuary: {
      cost: 0,
      hp: 210,
      shape: 'rect' as const,
      w: 4,
      h: 4,
      loot: 6,
      scars: true,
      interval: 5.0,
      label: 'Sanctuary',
      upgradeOf: 'temple' as const,
    },
    academy: {
      cost: 28,
      hp: 180,
      shape: 'rect' as const,
      w: 4,
      h: 4,
      loot: 6,
      scars: true,
      interval: 8.0,
      label: 'Academy',
      base: true,
    },
  } satisfies Record<string, BuildingDef>,
} as const

export type BuildingKind = keyof typeof balance.buildings
export type ShopKind = {
  [K in BuildingKind]: (typeof balance.buildings)[K] extends { base: true } ? K : never
}[BuildingKind]

export type UpgradeBase = keyof typeof balance.upgrades

export const SHOP_KINDS: ShopKind[] = (
  Object.keys(balance.buildings) as BuildingKind[]
).filter((kind) => 'base' in balance.buildings[kind] && balance.buildings[kind].base) as ShopKind[]

export function isWallKind(kind: BuildingKind): boolean {
  return kind === 'wall'
}

export function isTowerKind(kind: BuildingKind): boolean {
  const spec = balance.buildings[kind]
  return 'range' in spec && spec.range !== undefined && !('spawns' in spec && spec.spawns)
}

export function isEcoKind(kind: BuildingKind): boolean {
  const spec = balance.buildings[kind]
  return 'goldPulse' in spec && spec.goldPulse !== undefined
}

export function isMilitaryKind(kind: BuildingKind): boolean {
  const spec = balance.buildings[kind]
  return 'spawns' in spec && spec.spawns !== undefined
}

/** Units filed out when a military pulse completes. Omitted counts as one. */
export function spawnBatchSize(kind: BuildingKind): number {
  const spec = balance.buildings[kind]
  if (!('spawnCount' in spec) || spec.spawnCount === undefined) return 1
  return spec.spawnCount
}

export function buildingLabel(kind: BuildingKind): string {
  return balance.buildings[kind].label
}

/** Euclidean tiles before a unit peels off its route. Only the ranged role keeps the wider ring. */
export function engageRangeFor(role: UnitRole): number {
  return role === 'ranged' ? balance.fight.rangedEngageRange : balance.fight.engageRange
}
