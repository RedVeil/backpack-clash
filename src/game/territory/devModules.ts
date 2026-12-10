import type { TerritoryModule } from './interaction'

/** Each package can opt into the development scene by owning its own entry file. */
const modules = import.meta.glob<TerritoryModule>([
  './buildings/module.ts',
  './market/module.ts',
  './terrain/module.ts',
], { import: 'default', eager: true })

export function territoryDevModules(only: string | null): TerritoryModule[] {
  return Object.values(modules).filter(({ id }) => only === null || id === only)
}
